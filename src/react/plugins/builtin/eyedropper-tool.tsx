import type { ComponentType } from 'react'
import { PipetteIcon as PipetteGlyph } from './tool-icons.js'
import type { ReactEditorPlugin, ToolIconProps, ToolOptionsProps, ToolPresentationDefinition } from '../types.js'
import { useEditor } from '../../editor/editor-context.js'
import { useI18n } from '../../../i18n/index.js'

/**
 * CUT-07-EYEDROPPER：取色器工具。
 *
 * 画布左键点击时由 `CanvasViewport` 调用 `sampleDocumentColor()`（文档原生合成采样），
 * 采样结果写入 `drawingStyle.fill`；本组件只展示当前取到的颜色与提示。
 */
function EyedropperIcon({ active: _active, disabled: _disabled }: ToolIconProps): React.ReactNode {
  return <PipetteGlyph />
}

function EyedropperOptions({ toolId }: ToolOptionsProps): React.ReactNode {
  const { t } = useI18n()
  const { drawingStyle } = useEditor()
  return (
    <div className="canvasforge-eyedropper-options" data-canvasforge-tool-options={toolId}>
      <span>{t('tool.canvasforge.builtin.eyedropper.sample')}</span>
      <output
        data-canvasforge-eyedropper-swatch
        aria-label={t('tool.canvasforge.builtin.eyedropper.swatch')}
        className="canvasforge-eyedropper-swatch"
        style={{ background: drawingStyle.fill }}
      />
      <span data-canvasforge-eyedropper-value>{drawingStyle.fill}</span>
      <span className="canvasforge-selection-options-hint">{t('tool.canvasforge.builtin.eyedropper.hint')}</span>
    </div>
  )
}

export const eyedropperToolPresentation: ToolPresentationDefinition = {
  toolId: 'canvasforge.builtin.eyedropper',
  label: 'Eyedropper',
  labelKey: 'tool.canvasforge.builtin.eyedropper.label',
  icon: EyedropperIcon as ComponentType<ToolIconProps>,
  optionsComponent: EyedropperOptions as ComponentType<ToolOptionsProps>,
}

export const EYEDROPPER_TOOL_PLUGIN_ID = 'canvasforge.builtin.eyedropper-tool'

export function createEyedropperToolPlugin(): ReactEditorPlugin {
  return {
    id: EYEDROPPER_TOOL_PLUGIN_ID,
    version: '1.0.0',
    setup(context) {
      return context.registerToolPresentation(eyedropperToolPresentation)
    },
  }
}
