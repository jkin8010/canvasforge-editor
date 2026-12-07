<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/scoped-history/ · 版本 v0.4.2-alpha · 源文件 docs/04-editor-architecture/scoped-history.md -->

# 分层 History 与编辑子会话

- 状态：部分实现（Mask 精修参数草稿已用 `HistoryScopeManager` + `ScopedDraftHistory`；变形/贴图子会话与 `EditorProvider` 子 History 路由未接入）
- 更新：2026-12-02
- 产品决策：[ADR 0007](../adr/0007-scoped-edit-history.md)
- 交付：E1 契约（已实现）、E2 Mask 子会话（部分：精修参数草稿）、E7 贴图子会话（未接入）

## 1. 历史所有权

每个文档有主 History。导入图片、主编辑和接受首次 AI 抠图结果记录在主栈。用户进入 Mask 精修或对象贴图编辑时，创建属于该目标的子会话，拥有独立 Undo/Redo 栈和草稿。多个文档及不同编辑会话之间不共享栈。

```text
Document 主 History：导入 → 主图编辑 → 接受 AI Mask → 确认 Mask 精修 → 确认贴图
                                                  ↑              ↑
Mask 子会话：进入基线 → 画笔 → 修边 → Undo/Redo → 确认            │
Texture 子会话：进入基线 → 导入贴图 → 透视/网格 → Undo/Redo → 确认 ┘
```

HistoryTransaction.children 可用于显示主事务的内部步骤，但不能代替独立子栈。核心已提供 HistoryScopeManager 原型：各 scope 有独立 HistoryManager，record/undo/redo/invalidate 会推进 sessionRevision，isCurrent 用于拒绝过期任务；已关闭的 scope 不再有效，scopeId 在 manager 生命周期中不可复用，避免旧任务误命中新会话。ScopedDraftHistory 把不可变草稿值快照与子栈 Undo/Redo 绑定。AI Job 契约提供 isAiJobCurrentInScope，使用活跃 scope registry 校验任务，因此 Undo/Redo、显式失效或关闭都会让旧任务过期。Mask 精修面板首个接入此模式：参数草稿有独立 Undo/Redo，确认后一次写入主文档，取消丢弃草稿；Processor target 与完整 EditorProvider 子 History 路由仍待统一接入。

代码坐标：契约在 `src/core/contracts/history-scope.ts` 与 `src/core/contracts/scoped-draft-history.ts`，
接入点在 `src/react/plugins/builtin/masks-panel.tsx`（精修参数草稿）与 `src/react/plugins/builtin/layers-panel.tsx`（蒙版编辑器 scope manager）；
`src/react/warp`、`src/react/texture` 目前没有任何 scope 引用——这两处仍是主栈。不能以一直保持父事务打开并嵌套 beginTransaction 来伪造子栈。

## 2. Scope 和数据

目标契约包含 scopeId、kind（document/mask/texture）、documentId、parentScopeId、targetLayerId/targetMaskId、baseAssetRevision、baseMaskRevision、sessionRevision、entry checkpoint 和 draft 资源。scopeId 唯一标识一次进入的会话，不仅是工具或 Layer ID。编辑视图（如 overlay、mask-only、texture-tile、texture-on-subject）是同一 scope 的预览状态，不创建新 Scope，也不清空 Undo/Redo。

主文档是已确认事实来源，子会话有显式 DraftDocument/局部覆盖。Renderer 可以预览草稿，但读取、导出和 AI 输入必须明确选择主文档还是 active draft。子编辑不以临时覆写主文档后“猜测恢复”实现。

各 scope 内一笔画、一段滑杆交互或一次确认 AI 结果是一条事务；新编辑只清除该 scope 的 redo。纯 Overlay/Viewport、未接受 AI 预览、失败和取消不记为编辑事务。

Mask 与贴图可在合成视图和沉浸式视图间切换。切换不改变 Draft、目标资源、scopeId 或 sessionRevision。画布直接操作和属性栏数值编辑都写入同一 Draft，并按用户操作语义进入同一个 Scope History；视图模式、平铺开关、Overlay opacity 和画布导航不进入像素编辑历史。Mask 的灰度/Alpha 显示只是同一 Mask 数据的不同检查方式。

## 3. 进入、确认和取消

| 操作 | 子会话 | 主 History |
| --- | --- | --- |
| 进入 Mask/贴图 | 捕获最新已确认基线，创建独立草稿和空栈 | 不新增 |
| 本地编辑、接受局部 AI | 更新草稿及子栈 | 不新增 |
| 子 Undo/Redo | 仅回退/重做子草稿 | 不动 |
| 确认 | 验证基线，排空处理任务，冻结草稿 | 净变化一次原子事务；无净变化不新增 |
| 取消 | 失效任务，释放草稿/预览，返回进入时基线 | 不新增，也不清除主 redo |
| 主 Undo 确认项 | 回到确认前的完整资源与参数 | 一次撤销整个子编辑结果 |
| 主 Redo 确认项 | 恢复已保存结果 | 不重新执行 AI 模型 |

确认时提交资源引用、Mask/贴图参数及来源关系，reverse patches 必须覆盖全部改动。确认失败保留可继续编辑的子草稿，不错误关闭会话；临时资源只有确认后转为主文档资源。历史/redo 仍引用的资源不能提前回收。

首版一个文档同时只有一个活动编辑子会话。切换目标/切文档/关闭须明确确认或取消未提交草稿；不静默提交。重新进入同一 Mask 创建基于最新结果的新子栈，首版不恢复上一次已关闭会话的每笔 Undo；如需连续恢复子栈，后续增加显式 Session Checkpoint。

## 4. 快捷键和界面

编辑工作台以画布为主要操作面：Mask 缩略图双击打开独立 Mask Editor 模态工作区。弹窗有自己的画布、工具栏和工具属性栏；只复用主编辑器的工具能力与交互规范，不共享工具实例或活动 UI 状态。Mask Editor 的工具选择、参数、选择状态、视口和子 History 与主工作区隔离，以灰度 Mask 图像作为编辑目标。贴图定位/透视/网格控制也优先在画布直接完成。属性栏提供画布难以精确操作的数值、通道、羽化、强度、平铺与几何选项。两处控件双向同步并共用活动 Draft，属性栏编辑不会绕过子 History。编辑器需明确标识当前目标是 Mask 像素、贴图纹理像素还是贴图几何映射。

Mask Editor 有明确的保存/确认、不保存/取消和还原基线动作。确认把净变化一次性写入主文档并生成一条主 History 事务；取消丢弃子草稿且不清除主 Redo；还原回到进入时的 Mask 资源快照，并可由 Mask 子 History 撤销/重做。Mask 工具/对象颜色在写入 Mask 资源时统一灰度化，转换规则在 Rust Native/WASM 共用，所有几何及像素工具结果都必须纳入同一 Mask Draft。

Mask 沉浸式画布隐藏原图，仅显示并编辑黑白灰 Mask；贴图纹理视图隐藏主体，支持纹理平铺并直接编辑纹理；返回主体视图检查透视投影、Mask 遮挡和最终合成。显示上下文切换保持当前 scope 和撤销栈。

Undo/Redo 路由到活动 scope。子栈为空时按钮禁用、快捷键无效，不回退主栈里的导入或 AI 抠图。活动区标题应显示“Mask 精修历史”或“贴图编辑历史”。返回主历史通过确认/取消完成，不能因焦点切到图层面板而隐式切栈。文本输入控件自身 Undo 的焦点行为单独保持。

首版子会话期间禁用主栈 Undo 和修改该目标的主操作，避免双栈争用；AI 等待期间可继续子编辑，但旧结果必须经过 revision 检查或显式重算。并行多子会话暂缓。

## 5. AI、Processor 与过期任务

任务携带 documentId、scopeId、sessionRevision、源 Asset/Mask revision。主 AI 抠图写主 scope；精修/贴图中的 AI 写对应子 scope。结果接受只能更新归属草稿，经用户确认退出才写主文档。

Undo/Redo 也递增会话 revision，不能因像素内容回到相同而让旧 Job 恢复有效。确认前等待或取消相关 Job；关闭/取消子会话使全部迟到返回失效。若主基线被外部替换，确认报告冲突，保留草稿，不自动覆盖。

## 6. 持久化

.mopng v1 保存确认后的文档、原始/派生资源和来源关系，不默认持久化全部 Undo/Redo。保存遇到活动草稿时提供明确的“确认并保存”或“仅保存已确认工程”，禁止把草稿悄悄塞入已确认 document.json；预览必须匹配实际保存版本。

崩溃恢复可后续保存独立 Draft Checkpoint，包含 scope/base revision；不能把 checkpoint 当成已确认工程或长期版本历史。恢复子栈与工程能重新打开是不同验收项。

## 7. 验收

- 导入→AI Mask→进入精修→多笔编辑，子 Undo 不撤销 AI Mask 或原图导入。
- 子栈为空不串到主栈；新子操作不清除主 redo，取消也不清除。
- 确认净变化一次主事务；主 Undo/Redo 完整恢复且不调用模型。
- 两个 Mask/两个贴图会话相互隔离，重新进入规则明确。
- 异步任务处理中 Undo、取消、切文档及关闭后迟到返回不写回。
- Apply Mask 在子草稿内不重复相乘；确认才更新主资产。
- 保存已确认工程时，文档与 preview 不包含未确认草稿。

## 8. E6 动画批处理扩展

HistoryScope.kind 扩展 animation。批量帧 Trim/锚点对齐在独立动画草稿内一次子事务提交，确认后一次主事务；播放/暂停/倍速等为预览状态。保持单活动 scope，转入单帧 Mask/贴图前明确处理未提交动画草稿；无约束嵌套子会话暂缓。Job 增加 animation/frame revisions，遵循 [APNG 动画规范](apng-animation-editor.md)。
