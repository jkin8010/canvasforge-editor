<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/interaction/history/ · 版本 v0.4.0-alpha · 源文件 docs/03-interaction/history.md -->

# History 交互

- 状态：部分实现（History Panel、合并与跳转已落地；分层子栈仍是目标）
- 最后验证：2026-12-01
- 事实来源：`CommandManager`、`HistoryManager`、React Undo/Redo 与快捷键、History Panel
- 技术参考：[Command 与 History](../04-editor-architecture/command.md)

## 已确认目标（2026-10-12）

图片导入、主编辑和首次 AI 抠图接受属于主 History；Mask 精修、贴图编辑分别使用独立子栈。活动子栈 Undo/Redo 不回退主栈，空栈也不串栈；确认净变化一次主事务，取消保留主文档/主 redo。首版单活动子会话，再次进入新建栈。完整规则与验收见 [分层 History](../04-editor-architecture/scoped-history.md)、[ADR 0007](../adr/0007-scoped-edit-history.md)。这是目标，当前单栈代码尚未支持。

## 当前基线

- Undo/Redo Button 位于 Context Options Bar。
- 支持 `Ctrl/Cmd+Z`、`Ctrl/Cmd+Shift+Z` 和 `Ctrl/Cmd+Y`。
- 新 Command 会清空 Redo Branch。
- Selection、Viewport 和 Layout 不进入 Document History。
- History Panel（`canvasforge.builtin.history`）显示完整时间线：当前项高亮，已撤销项降对比度但仍可点击回放。
- 点击任意一行 = 跳到那一步（`jumpToHistory(index)`），`-1` 是初始状态；跳转逐条倒带/重放，不是直接替换状态。
- 连续同类编辑在 800ms 窗口内合并成一条 Entry（Typing 同键、连续 Transform 同图层同模式），
  合并条目显示次数徽标；撤销一次即回退整段合并。窗口与合并键规则见
  [Command 与 History](../04-editor-architecture/command.md)。
- 尚无 Entry Rename、Branch 可视化或 Persistent History。

## 产品规则待研究

- Text Input 与连续 Transform 已按合并键合并（800ms 窗口）；Brush Stroke 与 Slider 的窗口与分段规则仍未定。
- AI Multi-step Task 是一个 Entry、多个 Patch，还是可展开 Group？
- 用户能否只接受或撤销 AI Result 的一部分？
- Save、Reload、Collaboration 与 Conflict 是否保留 History？
- History Panel 目前固定停靠在右下方；是否升为核心的常驻任务区域仍待判断。

## 最低原则

用户可见的持久化更改必须有可理解的撤销边界；失败任务和纯 Preview 不得污染 History。
