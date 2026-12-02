# CanvasForge Editor 路线图

状态：生效中
最后验证：2026-12-02（0.3.0-alpha 迭代）
事实来源：`CHANGELOG.md`、`docs/04-editor-architecture/*` 的「尚未实现」清单、`tests/` 中的可执行用例

本文件只记录**版本级意图**。单篇文档的状态表（如 `docs/04-editor-architecture/README.md`）才是能力级别的
事实来源；两者冲突时以代码与测试为准，并回改本文件。

## 0.1.0-alpha（已发布，2026-12-01）

Canonical Document、Engine Contract、Leafer 适配、CommandManager / Undo / Redo、React Workspace、
Mask 与 WASM 处理器、`.mopng` 容器、Agent Bridge v1、MCP 六个工具组、APNG / GIF / WebP 导出。
详见 `CHANGELOG.md`。

## 0.2.0-alpha（已发布，2026-12-01）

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

## 0.3.0-alpha（本次迭代）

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

## 0.4.0-alpha（计划，未实现）

按文档既有缺口排序，不改变已冻结契约：

1. **Command Palette** 与快捷键分发：目前快捷键仍直连 context，尚未由 `ActionDescriptor.shortcut` 派生。
2. **Mask / 贴图的独立 HistoryScope**：`scoped-history.md` 目标规范，目前与文档编辑同栈。
3. **持久化与 Asset 插件**（产品级 Persistence / Asset Service）。
4. **Panel 自由拖拽与 Floating**、Mobile/Tablet Layout。
5. **导出前 Rust 预览**（render-parity 方案 3.2）。

## 待澄清（未排期）

- ~~`apng-animation-editor.md` 标为「目标规范」~~：已在 0.3.0 对齐为「已实现」，并在文中标出仍属计划的 pivot sidecar 与局部帧优化。
- MCP 侧 `editor_export_apng` 与形状/文本图层渲染：`docs/mcp.md`「尚未提供」。
- `local-warp-and-agent-edit.md` 的 WARP-04（AI 候选 + Mask 限定 E2E）与 Rust 侧 `edgeMode: transparent`。
