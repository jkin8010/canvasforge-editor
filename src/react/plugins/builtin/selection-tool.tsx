import type { ComponentType } from 'react'
import { LassoIcon as LassoGlyph } from './tool-icons.js'
import type { ReactEditorPlugin, ToolIconProps, ToolPresentationDefinition } from '../types.js'
import { SelectionToolOptions } from './selection-options.js'

function SelectionIcon({ active: _active, disabled: _disabled }: ToolIconProps): React.ReactNode {
  return <LassoGlyph />
}

/**
 * Selection 工具（CUT-01C 阶段 1）。
 *
 * 只接入工具状态与标志位：选中本工具时 `activeToolId === 'canvasforge.builtin.selection'`，
 * 与 Mask Brush 天然互斥（单值 `activeToolId`），且 `canvas-viewport` 的既有映射会把
 * 引擎交互模式切回 `'select'`（非 mask-brush / 非 move 的默认分支），因此蒙版画笔
 * 模式不会残留。Marquee/Lasso 交互与选区 overlay、Draft History 属 CUT-02/03 与后续
 * 阶段，本文件不引入。
 */
export const selectionToolPresentation: ToolPresentationDefinition = {
  toolId: 'canvasforge.builtin.selection',
  label: 'Selection',
  labelKey: 'tool.canvasforge.builtin.selection.label',
  icon: SelectionIcon as ComponentType<ToolIconProps>,
  optionsComponent: SelectionToolOptions,
}

export const SELECTION_TOOL_PLUGIN_ID = 'canvasforge.builtin.selection-tool'

export function createSelectionToolPlugin(): ReactEditorPlugin {
  return {
    id: SELECTION_TOOL_PLUGIN_ID,
    version: '1.0.0',
    setup(context) {
      return context.registerToolPresentation(selectionToolPresentation)
    },
  }
}
