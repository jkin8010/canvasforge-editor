import type { ComponentType } from 'react'

import type { ToolIconProps, ToolOptionsProps, ToolPresentationDefinition } from '../types.js'
import { useI18n } from '../../../i18n/index.js'

/**
 * 指针工具：拖动**选区内部**的像素。
 *
 * 与"移动"的区别：移动工具拖的是整个图层（或平移画布），指针工具只搬运选区里的
 * 那块像素——就像 PS 里在选区内按下并拖动。没有选区时它不接管任何手势。
 */
export const POINTER_TOOL_ID = 'canvasforge.builtin.pointer'

function PointerIcon({ active, disabled }: ToolIconProps): React.ReactNode {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      data-active={active}
      data-disabled={disabled}
    >
      {/* 指针箭头 + 四向移动提示：说明它搬东西，而不是画东西 */}
      <path d="M6 3 L14 10 L10.2 10.8 L12 15 L10 16 L8.2 11.8 L6 13.6 Z" fill="currentColor" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
      <path d="M15.5 13.5 L18.5 13.5 M17 12 L18.5 13.5 L17 15" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function PointerOptions({ toolId }: ToolOptionsProps): React.ReactNode {
  const { t } = useI18n()
  return (
    <span className="canvasforge-move-options" data-tool-id={toolId}>
      {t('tool.canvasforge.builtin.pointer.options')}
    </span>
  )
}

export const pointerToolPresentation: ToolPresentationDefinition = {
  toolId: POINTER_TOOL_ID,
  label: 'Selection pointer',
  labelKey: 'tool.canvasforge.builtin.pointer.label',
  icon: PointerIcon as ComponentType<ToolIconProps>,
  order: 2,
  optionsComponent: PointerOptions as ComponentType<ToolOptionsProps>,
}

export const POINTER_TOOL_PLUGIN_ID = 'canvasforge.builtin.pointer-tool'

export function createPointerToolPlugin(): import('../types.js').ReactEditorPlugin {
  return {
    id: POINTER_TOOL_PLUGIN_ID,
    version: '1.0.0',
    setup(context) {
      return context.registerToolPresentation(pointerToolPresentation)
    },
  }
}
