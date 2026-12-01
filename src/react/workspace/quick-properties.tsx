import { useState } from 'react'
import type { Paint } from '../../core/index.js'
import { NumberInput } from '../components/number-input.js'
import { ColorPickerWithAlpha } from '../components/color-picker.js'
import { useEditor } from '../editor/editor-context.js'
import { useContinuousPatches } from '../editor/use-continuous-patches.js'
import { useI18n } from '../../i18n/index.js'

function paintParts(paint: Paint | undefined): { color: string; alpha: number; transparent: boolean } {
  if (!paint || paint.kind !== 'solid') return { color: '#000000', alpha: 100, transparent: !paint }
  const match = paint.color.match(/^#([\da-f]{3,8})$/i)
  if (!match) return { color: '#000000', alpha: 100, transparent: false }
  let hex = match[1] ?? '000000'
  if (hex.length === 3 || hex.length === 4) hex = hex.split('').map((part) => part + part).join('')
  return {
    color: `#${hex.slice(0, 6)}`,
    alpha: hex.length >= 8 ? Math.round(Number.parseInt(hex.slice(6, 8), 16) * 100 / 255) : 100,
    transparent: false,
  }
}

export function QuickProperties(): React.ReactNode {
  const { t } = useI18n()
  const editor = useEditor()
  const continuous = useContinuousPatches()
  const [openPicker, setOpenPicker] = useState<string | null>(null)
  const layerId = editor.selection.length === 1 ? editor.selection[0] : undefined
  const layer = layerId ? editor.document.layers[layerId] : undefined
  if (!layer) return null

  const setSize = (axis: 'width' | 'height', value: number): void => {
    const next = { ...layer.size, [axis]: Math.max(1, Math.round(value)) }
    continuous.apply([{ op: 'replace', path: ['layers', layer.id, 'size'], value: next }], `Set layer ${axis}`)
  }
  const setPaint = (field: 'fill' | 'stroke', color: string): void => {
    if (layer.type !== 'shape' && !(layer.type === 'text' && field === 'fill')) return
    const current = field === 'fill' ? layer.fill : layer.type === 'shape' ? layer.stroke : undefined
    const op = field === 'stroke' && layer.type === 'shape' && !current ? 'add' : 'replace'
    continuous.apply([{ op, path: ['layers', layer.id, field], value: { kind: 'solid', color } }], `Set layer ${field}`)
  }
  const paintControl = (field: 'fill' | 'stroke', paint: Paint | undefined): React.ReactNode => {
    const parts = paintParts(paint)
    const id = `${layer.id}:${field}`
    return <ColorPickerWithAlpha
      key={id}
      id={`canvasforge-quick-${field}`}
      label={field === 'fill' ? t('editor.quickProperties.fillColor') : t('editor.quickProperties.strokeColor')}
      value={parts.color}
      alpha={parts.alpha}
      transparent={parts.transparent}
      open={openPicker === id}
      onOpenChange={(open) => setOpenPicker(open ? id : null)}
      onChange={(color) => setPaint(field, color)}
      onAlphaChange={(alpha) => setPaint(field, `${parts.color}${Math.round(alpha * 255 / 100).toString(16).padStart(2, '0')}`)}
      onCommit={continuous.commit}
    />
  }

  return <div className="canvasforge-quick-properties" aria-label={t('editor.quickProperties.label')}>
    <span className="canvasforge-quick-properties-title">{layer.name}</span>
    {(layer.type === 'shape' || layer.type === 'text') && <label className="canvasforge-quick-paint"><span>{t('editor.quickProperties.fill')}</span>{paintControl('fill', layer.fill)}</label>}
    {layer.type === 'shape' && <>
      <label className="canvasforge-quick-paint"><span>{t('editor.quickProperties.stroke')}</span>{paintControl('stroke', layer.stroke)}</label>
      <label className="canvasforge-quick-stroke-width"><span>{t('editor.quickProperties.strokeWidthShort')}</span><NumberInput aria-label={t('editor.quickProperties.quickStrokeWidth')} min={0} step={0.5} value={layer.strokeWidth ?? 0} onCommit={continuous.commit} onChange={(value) => {
        const op = layer.strokeWidth === undefined ? 'add' : 'replace'
        continuous.apply([{ op, path: ['layers', layer.id, 'strokeWidth'], value: Math.max(0, value) }], 'Set shape stroke width')
      }} /></label>
    </>}
    <label className="canvasforge-quick-size"><span>{t('editor.quickProperties.widthShort')}</span><NumberInput aria-label={t('editor.quickProperties.quickWidth')} min={1} value={layer.size.width} onChange={(value) => setSize('width', value)} onCommit={continuous.commit} /></label>
    <label className="canvasforge-quick-size"><span>{t('editor.quickProperties.heightShort')}</span><NumberInput aria-label={t('editor.quickProperties.quickHeight')} min={1} value={layer.size.height} onChange={(value) => setSize('height', value)} onCommit={continuous.commit} /></label>
  </div>
}
