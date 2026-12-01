import type { ComponentType } from 'react'
import type { ToolIconProps, ToolOptionsProps, ToolPresentationDefinition } from '../types.js'
import { useI18n } from '../../../i18n/index.js'

export const MOVE_TOOL_ID = 'canvasforge.builtin.move'

function MoveIcon({ active, disabled }: ToolIconProps): React.ReactNode {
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
      <path
        d="M10 2 L10 18 M2 10 L18 10"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path d="M10 2 L7 5 L13 5 Z" fill="currentColor" />
      <path d="M10 18 L7 15 L13 15 Z" fill="currentColor" />
      <path d="M2 10 L5 7 L5 13 Z" fill="currentColor" />
      <path d="M18 10 L15 7 L15 13 Z" fill="currentColor" />
    </svg>
  )
}

function MoveOptions({ toolId }: ToolOptionsProps): React.ReactNode {
  const { t } = useI18n()
  return (
    <span className="canvasforge-move-options" data-tool-id={toolId}>
      {/*
        提示与工具名重复时不再渲染，避免参数栏出现空占位。
        移动工具本身就是"拖动"的意思，再写一遍等于噪音。
      */}
      {t('tool.canvasforge.builtin.move.options') || null}
    </span>
  )
}

export const moveToolPresentation: ToolPresentationDefinition = {
  toolId: MOVE_TOOL_ID,
  label: 'Move',
  labelKey: 'tool.canvasforge.builtin.move.label',
  icon: MoveIcon as ComponentType<ToolIconProps>,
  order: 1,
  optionsComponent: MoveOptions as ComponentType<ToolOptionsProps>,
}

export const MOVE_TOOL_PLUGIN_ID = 'canvasforge.builtin.move-tool'

export function createMoveToolPlugin(): import('../types.js').ReactEditorPlugin {
  return {
    id: MOVE_TOOL_PLUGIN_ID,
    version: '1.0.0',
    setup(context) {
      const unregister = context.registerToolPresentation(moveToolPresentation)
      return unregister
    },
  }
}
