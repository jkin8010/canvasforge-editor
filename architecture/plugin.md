<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/plugin/ · 版本 v0.4.1-alpha · 源文件 docs/04-editor-architecture/plugin.md -->

# Plugin 机制

- 状态：部分实现
- 最后代码核对：2026-10-12
- 事实来源：`src/core/plugins`、`src/react/plugins` 与相关测试
- 关联：[ADR 0004](../adr/0004-external-services-as-plugins.md)

## 范围

当前只支持由 Editor 或宿主在构建时提供的可信 Plugin，不加载第三方远程脚本，因此暂不提供 Sandbox 或 Permission System。

Core Manager 使用固定插件列表整体 start/stop；React Host 也提供整体生命周期。单插件热安装、卸载、替换及多 AI Provider 注册表均是待开发能力，目标见 [AI 插件与任务运行时](ai-plugin-architecture.md)。模型配置动态变更不等于任意远程脚本加载。

## Core 与 React Plugin

Core Contribution 与 React Presentation 分离，保证 `src/core` 不导入 React。

```ts
interface CoreEditorPlugin {
  id: string
  version: string
  requires?: PluginDependency[]
  setup(context: PluginSetupContext): void | PluginCleanup | Promise<void | PluginCleanup>
}

interface ReactEditorPlugin {
  id: string
  version: string
  setup(context: ReactPluginSetupContext): void | PluginCleanup
}
```

Core Plugin Manager 已实现依赖排序、精确版本匹配、Setup Rollback、Cleanup 和 Duplicate Guard；version 检查目前不是 semver 范围协商。React Plugin Host 已实现 Tool Presentation、Panel Registration、错误隔离与 Disposal Lifecycle，但没有 requires 依赖字段或异步 setup。

## Service Plugin

Persistence、Asset、AI、Telemetry 等外部依赖由 Plugin 提供 Typed Service Token。一个 Single-provider Token 只能有一个 Provider；重复 Provider 在启动时失败。

```ts
const DocumentRepositoryToken =
  createServiceToken<DocumentRepository>('document.repository')
```

Integration Plugin 拥有 API Client、Authentication、Retry Policy 和相关 UI Contribution。其他模块只能通过 Service Token 获取它。

## Tool 与 Panel

当前 React Presentation Registry 支持 Tool 和 Panel。Tool 提供 ID、Label、Icon、Order 与可选 Options Component；Panel 提供 ID、Title、Component、Default Dock 与尺寸约束。

已内置 Move、Text、Shape Tool Presentation，以及 Layers、Properties Panel。Action Registry、Application Menu
与快捷键分发已由 `src/react/actions` 与 `src/react/workspace/menu-bar.tsx` 提供（0.3.0-alpha），
插件可通过 `actionRegistry` 注入自己的动作。完整 Core Tool Registry、Serializer Contribution
与 Tool/Panel 的动态 Contribution 仍待实现或扩展。

## 失败隔离

- Core Setup 失败会清理该插件注册资源并回滚已启动的所有插件；依赖缺失/循环/版本不匹配会阻止启动。
- React Setup 失败会报告诊断并继续其他插件初始化；不具备 Core 的依赖排序语义。
- Panel 使用 Error Boundary 隔离渲染错误。
- Cleanup 必须移除 Listener、Timer、Worker 和资源。
- 文档中的 Plugin Data 应按 Plugin ID Namespace 保存。

## 待研究问题

- AI Provider/能力/UI/Workflow 作为现有插件的贡献类型；契约和单插件动态生命周期按 E1/E3 实施。
- 第三方插件是否需要 Capability Permission 和 Sandbox？
- Format Import/Export 应作为 Plugin、Service 还是 Engine Capability？
