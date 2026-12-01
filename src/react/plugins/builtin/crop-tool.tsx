import type { ComponentType } from 'react'
import { CropIcon as CropGlyph } from './tool-icons.js'
import type { ReactEditorPlugin, ToolIconProps, ToolPresentationDefinition } from '../types.js'
import { CropToolOptions } from './crop-options.js'

function CropIcon({ active: _active, disabled: _disabled }: ToolIconProps): React.ReactNode {
  return <CropGlyph />
}

/** CUT-07：破坏式裁切工具（画布拖框 + 四角/四边调整 + 参数栏应用/取消）。 */
export const cropToolPresentation: ToolPresentationDefinition = {
  toolId: 'canvasforge.builtin.crop',
  label: 'Crop',
  labelKey: 'tool.canvasforge.builtin.crop.label',
  icon: CropIcon as ComponentType<ToolIconProps>,
  optionsComponent: CropToolOptions,
}

export function createCropToolPlugin(): ReactEditorPlugin {
  return {
    id: 'canvasforge.builtin.crop-tool',
    version: '1.0.0',
    setup(context) {
      return context.registerToolPresentation(cropToolPresentation)
    },
  }
}
