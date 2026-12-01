export type {
  PanelDefinition,
  PanelProps,
  ReactEditorPlugin,
  ReactPluginSetupContext,
  ToolIconProps,
  ToolOptionsProps,
  ToolPresentationDefinition,
} from './types.js'

// 内置插件工厂与配置类型：Host 需要它们来组装工作区并定制行为。
export * from './builtin/index.js'
