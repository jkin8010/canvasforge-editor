export type EditorDiagnosticCategory = 'engine' | 'plugin' | 'panel' | 'layout'

export interface EditorDiagnostic {
  category: EditorDiagnosticCategory
  code: string
  message: string
  cause?: unknown
}

export type {
  PanelDefinition,
  PanelProps,
  ReactEditorPlugin,
  ReactPluginSetupContext,
  ToolIconProps,
  ToolOptionsProps,
  ToolPresentationDefinition,
} from './plugins/index.js'

export type {
  LayoutStorage,
  WorkspaceLayout,
  WorkspaceLayoutController,
} from './layout/index.js'
