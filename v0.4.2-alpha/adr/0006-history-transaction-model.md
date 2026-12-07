<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/adr/0006-history-transaction-model/ · 版本 v0.4.2-alpha · 源文件 docs/adr/0006-history-transaction-model.md -->

# ADR 0006：History 以用户事务为单位，不按 Command 合并

- 状态：Proposed
- 日期：2026-09-29

2026-10-12 补充：Mask/贴图独立撤销栈由 [ADR 0007](0007-scoped-edit-history.md) 明确；本条的 children 表示可展开事务，不作为独立 HistoryScope 实现。

## 决策

一次用户可理解的操作对应一个 `HistoryTransaction`。拖动、旋转、缩放、滑杆和文字输入在交互会话结束时提交；AI Workflow 可以形成一个父级 History Item，并保留可展开的子步骤。Preview、取消和失败不进入 History。

每个事务记录 `baseRevision`、forward patches、reverse patches、来源和用户可读标签。新提交会清空 redo 分支；过期 Proposed Patch 必须拒绝，不能静默覆盖新文档状态。

## 边界

当前会话 Undo/Redo、自动保存 checkpoint、崩溃恢复和长期版本历史是不同机制。是否在重新打开文档时恢复 Undo 栈由项目持久化策略决定，不能隐含在 History Item 中。
