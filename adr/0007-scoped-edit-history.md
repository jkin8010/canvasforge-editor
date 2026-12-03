<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/adr/0007-scoped-edit-history/ · 版本 v0.4.1-alpha · 源文件 docs/adr/0007-scoped-edit-history.md -->

# ADR 0007：抠图和贴图编辑使用独立 History 子会话

- 状态：Accepted（目标决策，实施待 E1/E2/E7）
- 日期：2026-10-12
- 依据：用户明确要求 Mask 精修和贴图编辑具有独立于前序图片编辑/AI 抠图的 History。

## 决策

Document 主栈记录已确认工程操作。Mask 和贴图各有独立 EditingSession 草稿及 HistoryScope，内部 Undo/Redo 不回退主栈。确认净变化作为一个主事务，取消不影响主文档或主 redo；子栈为空禁止自动路由主栈。

事务粒度仍沿用 ADR 0006 的“一次用户操作一事务”目标，但 transaction.children 只是审计/显示结构，不能实现独立 Undo 栈。首版单活动子会话，确认/取消后关闭；再次进入创建新子栈。

## 影响

需要 Scope 路由、草稿 Projection、任务 session revision、原子接受与资源生命周期。当前单栈和单 openTransaction 实现须扩展，不能宣称已支持。工程 v1 只保存已确认结果；完整 Undo 持久化和多子会话并行另行规划。

行为及验收见 [分层 History](../04-editor-architecture/scoped-history.md)。
