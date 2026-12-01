# Command 与 History

- 状态：部分实现
- 最后代码核对：2026-10-12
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

## 尚未实现

- 面向所有功能的统一 Action Registry
- 连续 Transform、Typing 与 Brush Stroke 的 Command Merge
- History Panel 与可视化 Entry Selection
- Persistence、协作或 Agent Patch 的 Conflict Policy
- 独立 Mask/贴图/动画 HistoryScope、草稿确认与取消；完整跨文档操作和高级 Macro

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
