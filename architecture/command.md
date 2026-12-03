<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/command/ · 版本 v0.4.0-alpha · 源文件 docs/04-editor-architecture/command.md -->

# Command 与 History

- 状态：部分实现（History 合并、跳转与统一 Action Registry 已落地；Typing/Brush 手势合并、Conflict Policy 与分层子栈未做）
- 最后代码核对：2026-12-01
- 事实来源：`src/core/commands`、`src/react/editor`、`tests/core/command-manager.test.ts`
- 关联：[History 交互规范](../03-interaction/history.md)、[Canonical Document Model](document-model.md)

## 已实现

- `CommandManager.execute()` 接收 Command 与正向 Patch。
- Undo 使用 Reverse Patch 恢复上一文档状态。
- Redo 重放已撤销的 Command。
- 执行新 Command 会清空 Redo Stack。
- 空 Stack 上的 Undo/Redo 是安全 No-op。
- React Editor Context 暴露 History State、`undo()` 与 `redo()`。
- 支持 `Ctrl/Cmd+Z`、`Ctrl/Cmd+Shift+Z` 与 `Ctrl/Cmd+Y`。
- 已有 TransactionManager、HistoryTransaction 与 ProposedPatch 基础；单 openTransaction/Undo 栈，不支持独立子 History。
- Command Merge：`Command.mergeKey`/`TransactionOptions.mergeKey` 相同、kind/source 相同、revision 连续、
  且落在 `DEFAULT_HISTORY_MERGE_WINDOW_MS`（800ms）内时合并成一条 Entry；`forwardPatches` 正序追加、
  `reversePatches` 逆序前置，因此一次 Undo 回退整段合并。撤销或新分支会切断合并。
- 连续 Transform 手势在 `editor-provider` 里给合并键 `transform:<mode>:<sortedLayerIds>`。
- `HistoryState.entries` 是**完整时间线**（含已撤销项，带 `mergeCount`），`currentIndex` 是游标。
- 任意位置跳转：`CommandManager.jumpTo(index)` → `TransactionManager.jumpTo(index)` → React `jumpToHistory(index)`；
  `-1` 为初始状态。越界抛 `RangeError`、非整数抛 `TypeError`、有 openTransaction 时显式 reject。
- History Panel（`canvasforge.builtin.history`）：可点行、当前项 `aria-current`、已撤销项可点回放、合并徽标。

## 尚未实现

- Typing 与 Brush Stroke 的 Command Merge（Transform 已按合并键自动合并）
- Persistence、协作或 Agent Patch 的 Conflict Policy
- 独立 Mask/贴图/动画 HistoryScope 的完整接入、草稿确认与取消；完整跨文档操作和高级 Macro

统一 Action Registry 已在 0.3.0-alpha 落地（`src/react/actions/registry.ts`、`src/react/actions/builtin.ts`、
`src/react/workspace/menu-bar.tsx`）。它与本文的 Command 是两层：Action 负责入口、门禁与展示，
Command 负责文档补丁与 History——动作最终仍落到 `CommandManager.execute`。

## 执行流程

```text
Tool / Panel / Shortcut
        ↓
CommandManager.execute(command, patches)
        ↓
Document Patch Validation + Apply
        ↓
Engine Projection
        ↓
Undo Stack / React Subscription
```

当前一些 Panel 会直接通过 Editor Context 提交 Patch；完整 Action Layer 仍是目标架构，而不是已实现事实。

## Undo/Redo 规则

- 只有持久化 Document Mutation 进入 History。
- Selection、Viewport、Active Tool 与 Dock Layout 不进入 Document History。
- Engine Preview 不应成为独立 Entry；交互完成时提交一次 Command。
- 新 Command 执行后，原 Redo Branch 失效。

## 与产品规范的边界

本页记录技术机制。用户期待的 History 深度、合并时机、Panel 行为、失败反馈和 AI 操作可撤销范围由 [History 交互规范](../03-interaction/history.md)定义。

当前新目标以 [分层 History](scoped-history.md) 为准，transaction.children 不能作为独立 Undo 栈。
