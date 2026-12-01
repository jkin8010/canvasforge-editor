import { useCallback, type ComponentType } from 'react'
import { ADJUSTMENT_KINDS, type AdjustmentDefinition } from '../../../core/index.js'
import type { PanelDefinition, PanelProps, ReactEditorPlugin } from '../types.js'
import { useEditor } from '../../editor/editor-context.js'
import { useI18n } from '../../../i18n/index.js'

const PANEL_ID = 'canvasforge.builtin.adjustments'

function AdjustmentsPanel(_: PanelProps): React.ReactNode {
  const { t } = useI18n()
  const { document, selection, applyPatches } = useEditor()
  const layerId = selection[0]
  const layer = layerId ? document.layers[layerId] : undefined
  const adjustments = layer?.adjustments ?? []

  const addAdjustment = useCallback((kind: AdjustmentDefinition['kind']) => {
    if (!layer) return
    const adjustment: AdjustmentDefinition = {
      id: `adjustment-${Date.now()}`,
      kind,
      amount: 0,
      enabled: true,
    }
    void applyPatches([{
      op: adjustments.length === 0 ? 'add' : 'replace',
      path: ['layers', layer.id, 'adjustments'],
      value: [...adjustments, adjustment],
    }], 'Add adjustment')
  }, [adjustments, applyPatches, layer])

  const updateAdjustment = useCallback((index: number, value: number) => {
    if (!layer) return
    const next = adjustments.map((item, itemIndex) => itemIndex === index ? { ...item, amount: value } : item)
    void applyPatches([{ op: 'replace', path: ['layers', layer.id, 'adjustments'], value: next }], 'Adjust layer')
  }, [adjustments, applyPatches, layer])

  if (!layer) return <div className="canvasforge-adjustments-panel"><p className="canvasforge-placeholder-text">{t('panel.canvasforge.builtin.adjustments.empty')}</p></div>

  return (
    <div className="canvasforge-adjustments-panel" data-canvasforge-region="adjustments-panel">
      <div className="canvasforge-property-row">
        <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.adjustments.add')}</label>
        <select className="canvasforge-property-input" value="" onChange={(event) => {
          if (event.target.value) addAdjustment(event.target.value as AdjustmentDefinition['kind'])
        }}>
          <option value="">{t('panel.canvasforge.builtin.adjustments.choose')}</option>
          {/*
            选项文案走 i18n。
            之前直接渲染枚举值（exposure / hue-saturation…），中文界面里突然出现英文单词。
          */}
          {ADJUSTMENT_KINDS.map((kind) => (
            <option key={kind} value={kind}>{t(`panel.canvasforge.builtin.adjustments.kind.${kind}`)}</option>
          ))}
        </select>
      </div>
      {adjustments.length === 0
        ? <p className="canvasforge-placeholder-text">{t('panel.canvasforge.builtin.adjustments.none')}</p>
        : adjustments.map((adjustment, index) => (
          <div className="canvasforge-property-row" key={adjustment.id ?? `${adjustment.kind}-${index}`}>
            <label className="canvasforge-property-label">{t(`panel.canvasforge.builtin.adjustments.kind.${adjustment.kind}`)}</label>
            <input type="range" min="-1" max="1" step="0.01" value={adjustment.amount} onChange={(event) => updateAdjustment(index, Number(event.target.value))} />
            <span className="canvasforge-property-value">{Math.round(adjustment.amount * 100)}</span>
          </div>
        ))}
    </div>
  )
}

export const adjustmentsPanelDefinition: PanelDefinition = {
  id: PANEL_ID,
  title: 'Adjustments',
  titleKey: 'panel.canvasforge.builtin.adjustments.title',
  component: AdjustmentsPanel as ComponentType<PanelProps>,
  defaultDock: 'right-bottom',
  order: 1,
}

export const ADJUSTMENTS_PANEL_PLUGIN_ID = 'canvasforge.builtin.adjustments-panel'

export function createAdjustmentsPanelPlugin(): ReactEditorPlugin {
  return {
    id: ADJUSTMENTS_PANEL_PLUGIN_ID,
    version: '1.0.0',
    setup(context) {
      return context.registerPanel(adjustmentsPanelDefinition)
    },
  }
}
