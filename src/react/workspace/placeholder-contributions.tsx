import type { ComponentType } from 'react'
import type {
  ToolIconProps,
  ToolPresentationDefinition,
} from '../plugins/types.js'
import { PointerIcon } from './icons.js'
import { useI18n } from '../../i18n/index.js'

export const PLACEHOLDER_TOOL_ID = 'canvasforge.placeholder.pointer'

export const placeholderTool: ToolPresentationDefinition = {
  toolId: PLACEHOLDER_TOOL_ID,
  label: 'Pointer',
  labelKey: 'editor.tool.pointer',
  icon: PointerIcon as ComponentType<ToolIconProps>,
  // The pointer is the workspace's selection/marquee mode. It is a real
  // tool entry even though its selection behavior is implemented by the
  // active engine rather than by a separate React drawing tool.
  disabled: false,
  order: 0,
}
