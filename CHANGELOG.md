# Changelog

本项目所有值得注意的变更都记录在这里。格式遵循
[Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [0.1.2-alpha] - 2026-12-01

将 npm 包默认 README 切换为英文，并提供 `README.zh-CN.md` 中文入口。

[0.1.2-alpha]: https://github.com/jkin8010/canvasforge-editor/releases/tag/v0.1.2-alpha


发布流程与 npm Trusted Publishing 对齐，补齐 `release.yml`、环境绑定和当前版本元数据；功能基线沿用 0.1.0-alpha。

[0.1.1-alpha]: https://github.com/jkin8010/canvasforge-editor/releases/tag/v0.1.1-alpha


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