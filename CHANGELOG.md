# Changelog

本项目所有值得注意的变更都记录在这里。格式遵循
[Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [0.2.0-alpha] - 2026-12-01

主题：编辑历史从"能撤销"变成"能看清、能跳转、能合并"。

### Added

- `Command.mergeKey` 与 `TransactionOptions.mergeKey`：同一合并键的连续编辑在
  `DEFAULT_HISTORY_MERGE_WINDOW_MS`（800ms）窗口内合并为一条 History Entry。合并要求
  kind/source 相同、revision 连续，且中间没有撤销或新分支，否则自动断开。
- `HistoryState.entries` 改为携带 `HistoryEntrySummary`（`label`、`kind`、`source`、
  `affectedLayerIds`、`mergeCount`），并包含已撤销项；`currentIndex` 之后的即已撤销。
- `CommandManager.jumpTo(index)`、`TransactionManager.jumpTo(index)` 与 React
  `jumpToHistory(index)`：跳到任意历史位置（`-1` 为初始状态），逐条倒带/重放；
  越界、非整数或事务未提交时显式报错而不是静默失败。
- History Panel（插件 `canvasforge.builtin.history-panel`，面板 `canvasforge.builtin.history`）：
  完整时间线、当前项 `aria-current`、已撤销项降对比度但仍可点击回放、合并次数徽标。
- 连续 Transform 手势自动合并：手势期间以 `transform:<mode>:<sortedLayerIds>` 作为合并键。
- 文案：`panel.canvasforge.builtin.history.*` 中英双语。

### Changed

- `HistoryManager` 可注入 `{ now, mergeWindowMs }`；`TransactionManager` 与
  `CommandManager` 接受外部 `HistoryManager`（测试用它钉住时钟与窗口）。默认行为不变。

### Docs

- 新增 `ROADMAP.md`，把文档里的「尚未实现」清单收敛成版本级计划。
- 更新 `docs/04-editor-architecture/{command,react-workspace,overview}.md` 与
  `docs/03-interaction/history.md` 的实现清单（History Panel、合并窗口、跳转语义）。

## [0.1.0-alpha] - 2026-12-01

首个公开 alpha 基线。仓库从零建立独立 Git 历史，版本号自此重新编号。

### Added

- 引擎无关的 Canonical Document（`EditorDocument`）与版本化 JSON Project Reader/Writer。
- Typed Service Token 与 Core Plugin Lifecycle；Engine Contract 与共享 Contract Test Suite。
- Leafer 渲染适配器（`@jkin8010/canvasforge-editor/engine-leafer`），Playground 默认入口。
- 旧版画布文档 Importer。
- CommandManager、Undo/Redo 与键盘快捷键。
- React Workspace、Editor Session、布局持久化；Selection、Move、Text、Rectangle、Ellipse。
- 图层面板与属性面板；Dock 缩放、折叠、浅色主题与 Vite Playground。
- 多文档管理与切换基础。
- 独立 Raster/Vector Mask、Mask Group、Channels 与 Mask Brush 基线。
- Rust/WASM Processor：Mask 与边缘精修、纯色键、Guided Matting、去色基础。
- `.mopng` 项目容器（ZIP 兼容）打包/解包，含流式与 OPFS 写入路径。
- Editor Agent Bridge v1：类型化 wire 契约、请求校验、动态 Capability Registry 与结果投影。
- MCP 服务端：六个工具，全部写操作按 `expectedRevision` 校验，路径经工作区守卫。
- APNG/GIF/WebP 导出与 PNG 元数据读写。

### Notes

- alpha 阶段 API 仍可能按 semver 预发布规则调整；破坏性变更只会在 minor 提级时发生。

[0.1.0-alpha]: https://github.com/jkin8010/canvasforge-editor/releases/tag/v0.1.0-alpha