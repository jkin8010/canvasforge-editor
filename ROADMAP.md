# CanvasForge Editor 路线图

状态：生效中
最后验证：2026-12-01（0.2.0-alpha 迭代）
事实来源：`CHANGELOG.md`、`docs/04-editor-architecture/*` 的「尚未实现」清单、`tests/` 中的可执行用例

本文件只记录**版本级意图**。单篇文档的状态表（如 `docs/04-editor-architecture/README.md`）才是能力级别的
事实来源；两者冲突时以代码与测试为准，并回改本文件。

## 0.1.0-alpha（已发布，2026-12-01）

Canonical Document、Engine Contract、Leafer 适配、CommandManager / Undo / Redo、React Workspace、
Mask 与 WASM 处理器、`.mopng` 容器、Agent Bridge v1、MCP 六个工具组、APNG / GIF / WebP 导出。
详见 `CHANGELOG.md`。

## 0.2.0-alpha（本次迭代）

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

## 0.3.0-alpha（计划，未实现）

按文档既有缺口排序，不改变已冻结契约：

1. **Application Menu**：`docs/04-editor-architecture/react-workspace.md`「尚未实现或不完整」第一条。
2. **Mask / 贴图的独立 HistoryScope**：`scoped-history.md` 目标规范，目前 Mask 编辑与文档编辑同栈。
3. **持久化与 Asset 插件**：`overview.md`「尚未完成」中的产品级 Persistence / Asset Service。
4. **Panel 自由拖拽与 Floating**、Mobile/Tablet Layout：`react-workspace.md` 剩余两条。
5. **导出前 Rust 预览**（render-parity 方案 3.2）：让文本渲染在导出前可见，减少"导出才不一样"的意外。

## 待澄清（未排期）

- `apng-animation-editor.md` 标为「目标规范」，而代码与测试已存在 APNG 能力——需要一次文档对齐。
- MCP 侧 `editor_export_apng` 与形状/文本图层渲染：`docs/mcp.md`「尚未提供」。
- `local-warp-and-agent-edit.md` 的 WARP-04（AI 候选 + Mask 限定 E2E）与 Rust 侧 `edgeMode: transparent`。
