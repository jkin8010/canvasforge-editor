import type { ComponentType } from 'react'

import type { PluginCleanup, Unregister } from '../../core/index.js'
import type { ObjectSelectionProvider } from '../selection/object-selection.js'

export interface ToolIconProps {
  active: boolean
  disabled: boolean
}

export interface ToolOptionsProps {
  toolId: string
}

export interface PanelProps {
  panelId: string
}

export interface ToolPresentationDefinition {
  toolId: string
  label: string
  /** i18n key（规范命名空间 `tool.<tool-id>.*`）；给出时优先于 `label` 显示。 */
  labelKey?: string
  icon: ComponentType<ToolIconProps>
  order?: number
  disabled?: boolean
  optionsComponent?: ComponentType<ToolOptionsProps>
  /**
   * 同 groupId 的工具在工具条上合并成一个**可展开的组**（Photoshop 式）。
   *
   * 为什么放在数据层而不是 UI 特判：形状、选区、笔刷都会各自成组，
   * 组内成员由插件注册决定；UI 只认 groupId，不写死任何工具名。
   */
  groupId?: string
  /** 组的无障碍/提示文案 i18n key；缺省用当前显示工具自己的 label。 */
  groupLabelKey?: string
}

export interface PanelDefinition {
  id: string
  title: string
  /** i18n key（规范命名空间 `panel.<panel-id>.*`）；给出时优先于 `title` 显示。 */
  titleKey?: string
  component: ComponentType<PanelProps>
  defaultDock: 'right-top' | 'right-bottom'
  order?: number
  minSize?: number
}

export interface ReactEditorPlugin {
  id: string
  version: string
  setup(context: ReactPluginSetupContext): void | PluginCleanup
}

export interface ReactPluginSetupContext {
  registerToolPresentation(definition: ToolPresentationDefinition): Unregister
  registerPanel(definition: PanelDefinition): Unregister
  /** CUT-05：注册 Object Selection Provider（插件能力；Mock 只在 Playground 注册）。 */
  registerObjectSelectionProvider(provider: ObjectSelectionProvider): Unregister
}
