<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/reference/roadmap/ · 版本 v0.4.1-alpha · 源文件 ROADMAP.md -->

# CanvasForge Editor 路线图

状态：生效中
最后验证：2026-12-03（0.4.1-alpha 发布）
事实来源：`CHANGELOG.md`、`docs/04-editor-architecture/*` 的「尚未实现」清单、`tests/` 中的可执行用例

本文件只记录**版本级意图**。单篇文档的状态表（如 `docs/04-editor-architecture/README.md`）才是能力级别的
事实来源；两者冲突时以代码与测试为准，并回改本文件。

## 0.1.0-alpha（已发布，2026-12-01）

Canonical Document、Engine Contract、Leafer 适配、CommandManager / Undo / Redo、React Workspace、
Mask 与 WASM 处理器、`.mopng` 容器、Agent Bridge v1、MCP 六个工具组（document / layer / asset / render /
action / proposal，共 16 个工具，清单见 `docs/mcp.md`）、APNG / GIF / WebP 导出。
详见 `CHANGELOG.md`。

## 0.2.0-alpha（已交付，随 0.3.0-alpha 一并发布）

主题：**编辑历史从"能撤销"变成"能看清、能跳转、能合并"**。

| 能力 | 状态 | 依据 |
| --- | --- | --- |
| Command Merge：同键、同 kind/source、revision 连续、窗口内合并成一条 entry | 已实现 | `src/core/history/history-manager.ts`、`tests/core/history/history-merge.test.ts` |
| 连续 Transform 手势自动合并（`transform:<mode>:<layers>`） | 已实现 | `src/react/editor/editor-provider.tsx` |
| History State 暴露完整时间线（含已撤销项 + `mergeCount`） | 已实现 | `src/core/commands/types.ts` |
| 任意下标跳转：`jumpToHistory` / `CommandManager.jumpTo` / `TransactionManager.jumpTo` | 已实现 | `tests/core/history/history-jump.test.ts` |
| History Panel（可点行、当前项 aria-current、已撤销项灰化、合并徽标） | 已实现 | `src/react/plugins/builtin/history-panel.tsx`、`tests/react/history-panel.test.tsx` |
| 面板与空态中英双语 | 已实现 | `src/i18n/bundles/{en-US,zh-CN}.ts` |

合并窗口默认 `DEFAULT_HISTORY_MERGE_WINDOW_MS = 800`，可用 `HistoryManagerOptions { now, mergeWindowMs }` 覆盖
（测试用它把时间钉死，生产代码走默认值）。

版本说明：0.2.0-alpha **没有独立 tag，也没有单独上 npm**。它在 0.3.0-alpha 发布时一并上线，
npm 版本序列是 0.1.2-alpha → 0.3.0-alpha。原因见 `CHANGELOG.md` 里 0.2.0-alpha 标题下的说明——
这批能力与 0.3.0 的菜单/动作注册表在同一批分支上，分开打 tag 会得到两个内容重叠的发行版。

## 0.3.0-alpha（已发布，2026-12-02）

主题：**动作只有一份定义——菜单、快捷键与宿主扩展都读同一张表**。

| 能力 | 状态 | 依据 |
| --- | --- | --- |
| `ActionDescriptor` 契约：id / labelKey / group / shortcut / 禁用理由 / 选中态 / run | 已实现 | `src/react/actions/types.ts` |
| `ActionRegistry`：注册即校验、重复 ID 原子失败、订阅与分组查询 | 已实现 | `src/react/actions/registry.ts`、`tests/react/action-registry.test.ts` |
| 17 个内置动作（Undo/Redo、选择、裁切、变形、贴图、背景预览） | 已实现 | `src/react/actions/builtin.ts` |
| Application Menu：Edit / Select / Image / Layer / View 五个菜单 | 已实现 | `src/react/workspace/menu-bar.tsx`、`tests/react/menu-bar.test.tsx` |
| WAI-ARIA menubar 键盘模型：左右切菜单、上下循环、Home/End、Esc 回焦 | 已实现 | `tests/react/menu-bar.test.tsx` |
| 快捷键展示（mac `⇧⌘Z` / 其他平台 `Ctrl+Shift+Z`） | 已实现 | `src/react/actions/shortcut.ts` |
| 快捷键分发：菜单栏接住无人认领的组合（无修饰键亦可、`⌥` 改写字符时按物理键位、`aria-keyshortcuts`） | 已实现 | `src/react/workspace/menu-bar.tsx`、`tests/react/shortcut.test.ts` |
| 入口门禁：变形/贴图入口共用 `layer-entry.ts`，失败理由逐条具名 | 已实现 | `src/react/actions/layer-entry.ts`、`tests/react/layer-entry.test.ts` |
| 参数栏入口提示：两侧独立、失败后自动清空 | 已实现 | `src/react/workspace/context-options-bar.tsx` |
| Host 覆盖：`showMenuBar` 隐藏菜单、`actionRegistry` 换表 | 已实现 | `src/react/workspace/workspace-shell.tsx` |

刻意不做：**File 菜单**。文档生命周期（新建/打开/保存/导出）属于 Host，编辑器只提供动作与面板，
不替宿主编排流程——这与 `automation-boundary.md` 的职责划分一致。

已知遗留（不在本版范围，已排进 0.4）：图层右键菜单仍是独立实现，未接 `ActionRegistry`；
Command Palette 未做。（键位表派生已在 0.4.0-alpha 交付，见下方 0.4 第 2 项。）

## 0.3.1-alpha（已发布，2026-12-02）

主题：**模块整理**。不新增能力，修的是模块边界与既有缺陷。

| 项 | 结果 | 依据 |
| --- | --- | --- |
| 迁移期再导出壳 | 已删除，调用方直指 `src/core/layers/*` | `src/react/clipping/`、`src/react/selection/` |
| 裁剪链解析 | O(N²)→O(N)（父级顺序缓存 + id→下标 Map） | `src/core/layers/clipping.ts` `createSiblingLookup` |
| 蒙版父链环保护 | 按查找键去重，悬空 `parentId` 保持旧语义 | `src/core/layers/mask-projection.ts` |
| playground | 纳入 `tsc`（`tsconfig.json` include），修基线判定与脏标记 | `playground/main.tsx` |
| 分层守卫 | `tests/meta/layering.test.ts` 禁止 core/engine/processor 反向依赖 | `tests/meta/layering.test.ts` |

## 0.4.0-alpha（已发布，2026-12-02）

本轮只交付第 2 项（键位表派生），其余仍未做——它们都在等交互或产品决策，不是缺代码：

| 项 | 结果 | 依据 |
| --- | --- | --- |
| 键位表派生 | 已实现：两处手写键位表删除，撤销/重做/全选/反选/取消选择全部走 `ActionDescriptor.shortcut` | `src/react/actions/dispatch.ts`、`tests/react/shortcut-dispatch.test.ts` |
| 备用键位 | 已实现：`aliases` 只参与分发、不渲染（重做 = `⇧⌘Z` + `Ctrl+Y`） | `src/react/actions/builtin.ts`、`tests/react/menu-bar.test.tsx` |
| 注册表同源 | 已实现：`getDefaultActionRegistry()` 即 `builtinActionRegistry`；注入时经 `EditorWorkspace` 同时喂给菜单与 provider | `src/react/actions/default-registry.ts`、`src/react/workspace/editor-workspace.tsx` |
| 门禁即查找 | 已实现：`findShortcutAction(..., isEnabled)` 跳过禁用候选，禁用不遮住可用 | `tests/react/editor-provider-shortcuts.test.tsx` |

以下按文档既有缺口排序，不改变已冻结契约：

1. **Command Palette**：动作已由同一份 registry 驱动，缺唤起入口、模糊搜索与最近使用排序。
2. **键位表派生**（**已实现**）：`editor-provider.tsx` 的两处手写键位表已删除，撤销/重做/全选/反选/取消选择
   全部走 `ActionDescriptor.shortcut`（重做另有只参与分发的 `Ctrl+Y` 别名），两个分发器共用
   `getDefaultActionRegistry()` 与 `findShortcutAction`。`Delete` / `Backspace` 与 resize-mode 切换留在 provider：
   前者依赖文本焦点与套索草稿状态，后者切的是引擎模式，都不是菜单项。
3. **Context Menu 归并**：图层右键菜单改用 `ActionRegistry`，与菜单栏共用门禁与禁用理由。
4. **Mask / 贴图的独立 HistoryScope**：Mask 精修参数草稿已有子栈（`masks-panel.tsx`），
   还要接像素编辑、贴图会话与 `EditorProvider` 的子 History 路由。
5. **Typing / Brush Stroke 的手势合并**：Transform 已按合并键自动合并，文本输入与画笔仍是一笔一条 entry。
6. **持久化与 Asset 插件**（产品级 Persistence / Asset Service）。
7. **Panel 自由拖拽与 Floating**、Mobile/Tablet Layout。
8. **导出前 Rust 预览**（render-parity 方案 3.2）。

## 待澄清（未排期）

- ~~`apng-animation-editor.md` 标为「目标规范」~~：已在 0.3.0 对齐为「已实现」，并在文中标出仍属计划的 pivot sidecar 与局部帧优化。
- MCP 侧 `editor_export_apng` 与形状/文本图层渲染：`docs/mcp.md`「尚未提供」。
- `local-warp-and-agent-edit.md` 的 WARP-04（AI 候选 + Mask 限定 E2E）与 Rust 侧 `edgeMode: transparent`。
- 文档仍列为缺口、但尚未进版本计划：完整 Crop / Mosaic / 滤镜流程（`react-workspace.md`）、
  文档级导出与异步任务一致性（`overview.md`）、Mask 叠加/强度与正式 Rust 文件输出闭环。
  这些是产品流程，需要先定交互再做，不进 0.4。
