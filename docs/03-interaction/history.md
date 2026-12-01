# History 交互

- 状态：部分实现，待研究验证
- 最后验证：2026-07-15
- 事实来源：`CommandManager`、React Undo/Redo 与快捷键
- 技术参考：[Command 与 History](../04-editor-architecture/command.md)

## 已确认目标（2026-10-12）

图片导入、主编辑和首次 AI 抠图接受属于主 History；Mask 精修、贴图编辑分别使用独立子栈。活动子栈 Undo/Redo 不回退主栈，空栈也不串栈；确认净变化一次主事务，取消保留主文档/主 redo。首版单活动子会话，再次进入新建栈。完整规则与验收见 [分层 History](../04-editor-architecture/scoped-history.md)、[ADR 0007](../adr/0007-scoped-edit-history.md)。这是目标，当前单栈代码尚未支持。

## 当前基线

- Undo/Redo Button 位于 Context Options Bar。
- 支持 `Ctrl/Cmd+Z`、`Ctrl/Cmd+Shift+Z` 和 `Ctrl/Cmd+Y`。
- 新 Command 会清空 Redo Branch。
- Selection、Viewport 和 Layout 不进入 Document History。
- 当前没有 History Panel、Entry Rename、Branch 或 Persistent History。

## 产品规则待研究

- Text Input、Transform、Brush 与 Slider 如何合并 Entry？
- AI Multi-step Task 是一个 Entry、多个 Patch，还是可展开 Group？
- 用户能否只接受或撤销 AI Result 的一部分？
- Save、Reload、Collaboration 与 Conflict 是否保留 History？
- History Panel 是否是核心任务区域还是高级恢复工具？

## 最低原则

用户可见的持久化更改必须有可理解的撤销边界；失败任务和纯 Preview 不得污染 History。
