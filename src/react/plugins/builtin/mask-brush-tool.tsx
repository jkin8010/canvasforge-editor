import type { ComponentType } from 'react'
import { PaintbrushIcon as PaintbrushGlyph } from './tool-icons.js'
import type { ReactEditorPlugin, ToolIconProps, ToolOptionsProps, ToolPresentationDefinition } from '../types.js'
import { useEditor } from '../../editor/editor-context.js'
import { useI18n } from '../../../i18n/index.js'

function BrushIcon({ active: _active, disabled: _disabled }: ToolIconProps): React.ReactNode {
  return <PaintbrushGlyph />
}

function BrushOptions({ toolId }: ToolOptionsProps): React.ReactNode {
  const { t } = useI18n()
  const { maskBrushSettings, setMaskBrushSettings } = useEditor()

  return (
    <div className="canvasforge-mask-brush-options" data-canvasforge-tool-options={toolId}>
      <span className="canvasforge-segment" role="radiogroup" aria-label={t('tool.canvasforge.builtin.mask-brush.targetAria')}>
        {(['normal', 'mask'] as const).map((target) => (
          <button
            key={target}
            type="button"
            role="radio"
            aria-checked={maskBrushSettings.target === target}
            data-active={maskBrushSettings.target === target}
            data-canvasforge-brush-target={target}
            onClick={() => setMaskBrushSettings({ target })}
          >
            {t(`tool.canvasforge.builtin.mask-brush.target.${target}`)}
          </button>
        ))}
      </span>
      {/*
        模式是互斥单选，用 segment 而不是下拉：
        四个选项一次可见，当前模式不用展开就能读到。
      */}
      {maskBrushSettings.target === 'mask' && <span className="canvasforge-segment" role="radiogroup" aria-label={t('tool.canvasforge.builtin.mask-brush.modeAria')}>
        {(['paint', 'erase', 'restore', 'refine'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={maskBrushSettings.mode === mode}
            data-active={maskBrushSettings.mode === mode}
            data-canvasforge-mask-brush-mode={mode}
            onClick={() => setMaskBrushSettings({ mode })}
          >
            {t(`tool.canvasforge.builtin.mask-brush.${mode}`)}
          </button>
        ))}
      </span>}
      <label>
        <span>{t('tool.canvasforge.builtin.mask-brush.size')}</span>
        <input
          aria-label={t('tool.canvasforge.builtin.mask-brush.sizeAria')}
          type="range"
          min="1"
          max="200"
          step="1"
          value={maskBrushSettings.radius}
          onChange={(event) => setMaskBrushSettings({ radius: Number(event.target.value) })}
        />
        <output>{Math.round(maskBrushSettings.radius)}</output>
      </label>
      <label>
        <span>{t('tool.canvasforge.builtin.mask-brush.hardness')}</span>
        <input
          aria-label={t('tool.canvasforge.builtin.mask-brush.hardnessAria')}
          type="range"
          min="0"
          max="1"
          step="0.01"
          value={maskBrushSettings.hardness}
          onChange={(event) => setMaskBrushSettings({ hardness: Number(event.target.value) })}
        />
        <output>{Math.round(maskBrushSettings.hardness * 100)}%</output>
      </label>
      <label>
        <span>{t('tool.canvasforge.builtin.mask-brush.opacity')}</span>
        <input
          aria-label={t('tool.canvasforge.builtin.mask-brush.opacityAria')}
          type="range"
          min="0"
          max="1"
          step="0.01"
          value={maskBrushSettings.opacity}
          onChange={(event) => setMaskBrushSettings({ opacity: Number(event.target.value) })}
        />
        <output>{Math.round(maskBrushSettings.opacity * 100)}%</output>
      </label>
    </div>
  )
}

export const maskBrushToolPresentation: ToolPresentationDefinition = {
  toolId: 'canvasforge.builtin.mask-brush',
  label: 'Brush',
  labelKey: 'tool.canvasforge.builtin.mask-brush.label',
  icon: BrushIcon as ComponentType<ToolIconProps>,
  optionsComponent: BrushOptions as ComponentType<ToolOptionsProps>,
}

export const MASK_BRUSH_TOOL_PLUGIN_ID = 'canvasforge.builtin.mask-brush-tool'

export function createMaskBrushToolPlugin(): ReactEditorPlugin {
  return {
    id: MASK_BRUSH_TOOL_PLUGIN_ID,
    version: '1.0.0',
    setup(context) {
      return context.registerToolPresentation(maskBrushToolPresentation)
    },
  }
}
