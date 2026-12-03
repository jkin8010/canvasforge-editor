<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/edge-refine-decontaminate/ · 版本 v0.4.1-alpha · 源文件 docs/04-editor-architecture/edge-refine-decontaminate.md -->

# Refine Edge → decontaminate-color：History/落点设计结论（EDGE-REFINE-02）

状态：**设计结论 / 暂停实现**。按 Lead 约束，不把 decontaminate 直接塞进 Edge Confirm，
避免主/子 History 半提交。

## 1. 事实

- `processor.decontaminateColor` 的输入是 **图层源图 + Mask**，输出是新的 **图层图像
  AssetResult**（`masks-panel.tsx` 的现有调用：`createProcessorResultPatches(currentDocument,
  layer.id, result)` → 替换 `layers.<id>.assetId`）。它不是 Mask 操作。
- Mask Editor 是独立子文档（`createMaskEditorDocument`），只含一张 Mask 灰度图层；Edge
  Confirm 写的是 **Mask Editor 子文档**的 `layers.<mask-editor-layer>.mask.assetId`，通过
  `maskEditorApplyPatches` 进入 Mask refinement 子 History。
- 外层主文档的 Mask 只有用户点击 `Save mask`（`saveMaskEditor`）时才写入，并且 Save 成功
  后立即 `closeMaskEditor`。
- 因此 Edge Confirm 后、Save 前，主文档 Mask 仍是旧值；此时若调用 decontaminate：
  - 用旧主 Mask 去色边 → 与刚确认的新 Mask 不一致；
  - 写 `layers.<outer>.assetId`/新 asset → 进入主 History，但 Mask 还在子 History；
  - 用户 Cancel 子会话可以丢弃 Mask，却无法自动回滚已写的主 History；
  - 失败时会出现“Mask 未落、图像已落”的半提交。
- 若把 decontaminate 合并进 guided matting 的 Mask 输出同样错误：它改的是源图 RGB，不是
  Alpha；会破坏独立撤销语义，也违反“不新增颜色/alpha 公式”。

## 2. 方案

### A（推荐 MVP）：保持两步显式操作
1. Edge brush Confirm → 子 History 一笔（Mask Editor 内）；
2. Save mask → 主 History 一笔（Mask 落主文档），Mask Editor 关闭；
3. 在现有 Masks 面板执行 Decontaminate edge colour → 主 History 第二笔，独立 Undo。
- 优点：零跨 History 半提交；现有 `masks-panel` 已用新 asset 替换 `assetId`，原图 asset
  保留在 History，Undo 恢复；Mask/Alpha 资产完全不动。
- 缺点：不是 Edge 模式内的一键按钮；UI 仍是两个面板/两次确认。

### B：Save 后自动串行两步（需要产品/契约确认）
在 `saveMaskEditor` 内：
1. 先提交 Mask patch（主 History 一笔）；
2. 用**刚保存的主文档 Mask** 调 `decontaminateColor`；
3. 再提交图像 asset patch（主 History 第二笔），然后关闭 Editor。
- 仍然是两次独立主 History 交易，Undo 顺序：先回图像，再回 Mask。
- 失败语义：第一步已提交、第二步失败 → 用户得到已保存 Mask 但无去色边；不是原子事务，
  但可重试/在 Masks 面板补偿。若产品要求“要么全有要么全无”，则必须新增跨主/子 History
  的复合事务 API，属于契约变更，本卡不做。
- 需要新增：Edge 模式去色边参数暂存（默认关）、Save 流程串联、第二笔 patch、失败提示、
  E2E 两次 Undo 语义。ETA 明显大于本卡 30 分钟设计窗口。

### C：把源图复制进 Mask Editor 子文档（不推荐）
子文档增加源图图层并在子会话内去色边，Save 时把 Mask + 新图像合并成一条主 patch。
- 单条主 History 无法独立撤销去色边；会改变 Mask Editor 文档结构与 Save 契约；
- 不满足“独立 Confirm/Undo”，且引入更大的跨文档资产生命周期风险。

## 3. 结论 / 提案

- 采用 **A** 作为可交付 MVP 语义：Edge Confirm（子 History）+ Save Mask（主 History）+
  现有 Masks 面板 Decontaminate edge colour（主 History），互不半提交。
- 若必须一键，批准 **B** 后再改：
  - 明确 `saveMaskEditor` 允许产生两笔主 History；
  - 失败时保留第一笔并提示可重试；
  - Edge 去色边始终默认关闭，且只在 Save 时执行。
- 任何方案都保持：decontaminate 只产出新 source asset、不写 Mask/Alpha；旧 source asset
  保留供 Undo；capability 缺失时禁用。

## 4. 未做（本卡）

- 未实现 Edge 模式内去色边 UI / 自动串行 / 复合事务；
- 未改主 History 契约、未改 Save 流程；
- 无代码提交，避免在未确认语义前产生半提交或错误图层写入。
