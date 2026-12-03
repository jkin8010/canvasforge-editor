<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/api/ · 版本 v0.4.0-alpha · 源文件 由 src 的公开导出类型生成 -->

# API 参考

> 按包入口划分，共 10 个入口、1343 个导出符号，版本 `0.4.0-alpha`。

这些页面在每次构建时用 TypeScript Compiler API 从 `src/` 抽取，签名不做手工简化。

| 入口 | 导入路径 | 导出数 | 说明 |
| --- | --- | --- | --- |
| [主入口](./main.md) | `@jkin8010/canvasforge-editor` | 524 | 默认入口：契约版本号加 core / engine / processor 三个面的再导出。 |
| [核心模型](./core.md) | `@jkin8010/canvasforge-editor/core` | 343 | 文档模型、命令与历史、插件注册表、选择集、贴图与资源。 |
| [渲染引擎契约](./engine.md) | `@jkin8010/canvasforge-editor/engine` | 31 | EditorEngine 接口、引擎工厂与 PhotoCraft 引擎实现。 |
| [Leafer 引擎](./engine-leafer.md) | `@jkin8010/canvasforge-editor/engine-leafer` | 4 | 基于 leafer-ui 的渲染引擎适配层。 |
| [React 工作区](./react.md) | `@jkin8010/canvasforge-editor/react` | 187 | EditorWorkspace 组件、会话 Provider、布局持久化与导出能力。 |
| [React 插件](./react-plugins.md) | `@jkin8010/canvasforge-editor/react/plugins` | 60 | 主机侧扩展点：面板、工具、插件上下文与内置插件工厂。 |
| [测试工具](./testing.md) | `@jkin8010/canvasforge-editor/testing` | 2 | 给宿主与测试用的内存实现与断言辅助。 |
| [图像处理器](./processor.md) | `@jkin8010/canvasforge-editor/processor` | 151 | Rust WASM 图像处理器客户端、栅格化输入与错误分类。 |
| [国际化](./i18n.md) | `@jkin8010/canvasforge-editor/i18n` | 23 | 无头国际化运行时与 locale 装载。 |
| [MCP 服务端](./mcp.md) | `@jkin8010/canvasforge-editor/mcp` | 18 | Model Context Protocol 服务端装配与无头会话。 |

## 契约版本

- 包版本：`0.4.0-alpha`
- 契约版本：`EDITOR_CONTRACT_VERSION` 由包入口导出，宿主据此判断兼容性
