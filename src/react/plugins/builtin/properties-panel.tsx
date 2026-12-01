import { useCallback, useEffect, useState, type ComponentType } from 'react'
import type { PanelDefinition, PanelProps } from '../types.js'
import type { EditorLayer, Paint } from '../../../core/index.js'
import { BLEND_MODES } from '../../../core/index.js'
import { useEditor } from '../../editor/editor-context.js'
import { ActionCandidates } from './action-candidates.js'
import { listFontsForUi } from '../../fonts/font-catalog.js'
import { loadFonts } from '../../fonts/font-loader.js'
import { NumberInput } from '../../components/number-input.js'
import { ColorPickerWithAlpha } from '../../components/color-picker.js'
import { useContinuousPatches } from '../../editor/use-continuous-patches.js'
import { useI18n } from '../../../i18n/index.js'

const PROPERTIES_PANEL_ID = 'canvasforge.builtin.properties'

function TraitIcon({ kind }: { kind: 'x' | 'y' | 'width' | 'height' | 'scale-x' | 'scale-y' | 'opacity' | 'blend' | 'rotation' | 'fill' | 'border' | 'radius' }): React.ReactNode {
  const paths: Record<string, string[]> = {
    // These axis glyphs mirror Lucide UnfoldHorizontal/Vertical SVGs.
    x: ['M16 12h6', 'M8 12H2', 'M12 2v2', 'M12 8v2', 'M12 14v2', 'M12 20v2', 'm19 15 3-3-3-3', 'm5 9-3 3 3 3'],
    y: ['M12 22v-6', 'M12 8V2', 'M4 12H2', 'M10 12H8', 'M16 12h-2', 'M22 12h-2', 'm15 19-3 3-3-3', 'm15 5-3-3-3 3'],
    'scale-x': ['M16 12h6', 'M8 12H2', 'M12 2v2', 'M12 8v2', 'M12 14v2', 'M12 20v2', 'm19 15 3-3-3-3', 'm5 9-3 3 3 3'],
    'scale-y': ['M12 22v-6', 'M12 8V2', 'M4 12H2', 'M10 12H8', 'M16 12h-2', 'M22 12h-2', 'm15 19-3 3-3-3', 'm15 5-3-3-3 3'],
    width: ['M2 8h12', 'M2 5v6', 'M14 5v6'],
    height: ['M8 2v12', 'M5 2h6', 'M5 14h6'],
    opacity: ['M3 8a5 5 0 0 1 10 0a5 5 0 0 1-10 0Z', 'M5 8h6'],
    blend: ['M4 4h8', 'M4 8h8', 'M4 12h8'],
    rotation: ['M13 7A5 5 0 1 0 8 13', 'M13 7V3', 'M13 7H9'],
    fill: ['M8 2s4 4 4 7a4 4 0 0 1-8 0c0-3 4-7 4-7Z'],
    border: ['M3 3h10v10H3z'],
    radius: ['M13 8V5a2 2 0 0 0-2-2H8', 'M3 8v3a2 2 0 0 0 2 2h3'],
  }
  const isLucideAxisIcon = kind === 'x' || kind === 'y' || kind === 'scale-x' || kind === 'scale-y'
  return (
    <svg className="canvasforge-trait-icon" viewBox={isLucideAxisIcon ? '0 0 24 24' : '0 0 16 16'} fill="none" aria-hidden="true">
      {(paths[kind] ?? []).map((d) => <path key={d} d={d} stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />)}
    </svg>
  )
}

function ScaleLockIcon({ locked }: { locked: boolean }): React.ReactNode {
  return (
    <svg className="canvasforge-scale-lock-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
      {locked
        ? <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        : <path d="M7 11V7a5 5 0 0 1 9.9-1" />}
    </svg>
  )
}

function roundToTwo(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : 0
}

function solidColor(paint: Paint | undefined, fallback: string): string {
  return paint?.kind === 'solid' && paint.color ? paint.color : fallback
}

function isTransparentPaint(paint: Paint | undefined): boolean {
  return paint === undefined
}

interface ColorParts {
  hex: string
  alpha: number
}

function colorParts(paint: Paint | undefined): ColorParts {
  const value = solidColor(paint, '#000000')
  const hexMatch = value.match(/^#([\da-f]{3,8})$/i)
  if (hexMatch) {
    let hex = hexMatch[1] ?? ''
    if (hex.length === 3 || hex.length === 4) hex = hex.split('').map((part) => part + part).join('')
    const alpha = hex.length >= 8 ? Math.round(Number.parseInt(hex.slice(6, 8), 16) / 255 * 100) : 100
    return { hex: `#${hex.slice(0, 6)}`, alpha: isTransparentPaint(paint) ? 0 : alpha }
  }
  const rgbaMatch = value.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i)
  if (rgbaMatch) {
    const alpha = rgbaMatch[4] === undefined ? 100 : Math.round(Number(rgbaMatch[4]) * 100)
    return {
      hex: `#${[rgbaMatch[1], rgbaMatch[2], rgbaMatch[3]].map((part) => Number(part).toString(16).padStart(2, '0')).join('')}`,
      alpha: isTransparentPaint(paint) ? 0 : alpha,
    }
  }
  return { hex: '#000000', alpha: isTransparentPaint(paint) ? 0 : 100 }
}

function ColorWithAlpha({
  id,
  label,
  paint,
  onChange,
  open,
  onOpenChange,
  onCommit,
}: {
  id: string
  label: string
  paint: Paint | undefined
  onChange(color: string): void
  onCommit?(): void
  open: boolean
  onOpenChange(open: boolean): void
}): React.ReactNode {
  const parts = colorParts(paint)
  const transparent = isTransparentPaint(paint)
  return (
    <ColorPickerWithAlpha
        id={id}
        label={label}
        value={parts.hex}
        alpha={parts.alpha}
        transparent={transparent}
        open={open}
        onOpenChange={onOpenChange}
        onChange={(color) => onChange(color)}
        onAlphaChange={(alpha) => onChange(`${parts.hex}${Math.round(alpha * 255 / 100).toString(16).padStart(2, '0')}`)}
        onCommit={onCommit}
      />
  )
}

function PropertiesPanelComponent(_: PanelProps): React.ReactNode {
  const { t } = useI18n()
  const editor = useEditor()
  const { document, selection } = editor
  const continuous = useContinuousPatches()
  const [scaleLocked, setScaleLocked] = useState(true)
  const [openColorPickerId, setOpenColorPickerId] = useState<string | null>(null)
  const [textDraft, setTextDraft] = useState('')

  const selectedId = selection[0]
  const layer = selectedId ? document.layers[selectedId] : undefined

  useEffect(() => {
    setTextDraft(layer?.type === 'text' ? layer.text : '')
  }, [layer?.id, layer?.type === 'text' ? layer.text : undefined])

  const updateLayer = useCallback(
    (layerId: string, field: string, value: unknown) => {
      continuous.apply([{
        op: 'replace',
        path: ['layers', layerId, field],
        value,
      }], `Set ${field}`)
    },
    [continuous],
  )

  const updateTransform = useCallback(
    (layerId: string, field: string, value: number) => {
      if (!layer) return
      continuous.apply([{
        op: 'replace',
        path: ['layers', layerId, 'transform', field],
        value: roundToTwo(value),
      }], `Set layer ${field}`)
    },
    [continuous, layer],
  )

  const updatePaint = useCallback((field: 'fill' | 'stroke', color: string) => {
    if (!layer || (layer.type !== 'shape' && layer.type !== 'text')) return
    if (field === 'stroke' && layer.type !== 'shape') return
    const isMissingStroke = field === 'stroke' && layer.type === 'shape' && !layer.stroke
    continuous.apply([{
      op: isMissingStroke ? 'add' : 'replace',
      path: ['layers', layer.id, field],
      value: { kind: 'solid', color },
    }], layer.type === 'text' ? 'Set text color' : 'Set shape color')
  }, [continuous, layer])

  const updateShapeNumber = useCallback((field: 'strokeWidth' | 'radius', value: number) => {
    if (!layer || layer.type !== 'shape') return
    continuous.apply([{
      op: layer[field] === undefined ? 'add' : 'replace',
      path: ['layers', layer.id, field],
      value: roundToTwo(Math.max(0, value)),
    }], `Set shape ${field}`)
  }, [continuous, layer])

  const updateScale = useCallback((axis: 'x' | 'y', value: number) => {
    if (!layer) return
    const next = Math.max(0.01, roundToTwo(value))
    const patches = [{
      op: 'replace' as const,
      path: ['layers', layer.id, 'transform', axis === 'x' ? 'scaleX' : 'scaleY'],
      value: next,
    }]
    if (scaleLocked) {
      const current = axis === 'x' ? layer.transform.scaleX : layer.transform.scaleY
      const other = axis === 'x' ? 'scaleY' : 'scaleX'
      const ratio = current === 0 ? 1 : (axis === 'x' ? layer.transform.scaleY / current : layer.transform.scaleX / current)
      patches.push({
        op: 'replace' as const,
        path: ['layers', layer.id, 'transform', other],
        value: Math.max(0.01, roundToTwo(next * ratio)),
      })
    }
    continuous.apply(patches, 'Set layer scale')
  }, [continuous, layer, scaleLocked])

  if (!layer) {
    return (
      <div className="canvasforge-properties-panel">
        <p className="canvasforge-placeholder-text">{t('panel.canvasforge.builtin.properties.empty')}</p>
      </div>
    )
  }

  return (
    <div className="canvasforge-properties-panel" data-canvasforge-region="properties-panel" onPointerUpCapture={continuous.commit}>
      <ActionCandidates />
      <section className="canvasforge-properties-section">
        <h3 className="canvasforge-properties-section-title">{t('panel.canvasforge.builtin.properties.section.transform')}</h3>
      <div className="canvasforge-property-row">
        <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.properties.field.name')}</label>
        <input
          type="text"
          className="canvasforge-property-input"
          value={layer.name}
          onChange={(e) => updateLayer(layer.id, 'name', e.target.value)}
        />
      </div>

        <div className="canvasforge-property-row canvasforge-property-row-pair">
        <div className="canvasforge-property-field">
          <label className="canvasforge-property-label" htmlFor="canvasforge-position-x"><TraitIcon kind="x" />{t('panel.canvasforge.builtin.properties.field.x')}</label>
          <NumberInput
            id="canvasforge-position-x"
            aria-label={t('panel.canvasforge.builtin.properties.field.x')}
            value={roundToTwo(layer.transform.x)}
            onChange={(value) => updateTransform(layer.id, 'x', value)}
            onCommit={continuous.commit}
          />
        </div>
        <div className="canvasforge-property-field">
          <label className="canvasforge-property-label" htmlFor="canvasforge-position-y"><TraitIcon kind="y" />{t('panel.canvasforge.builtin.properties.field.y')}</label>
          <NumberInput
            id="canvasforge-position-y"
            aria-label={t('panel.canvasforge.builtin.properties.field.y')}
            value={roundToTwo(layer.transform.y)}
            onChange={(value) => updateTransform(layer.id, 'y', value)}
            onCommit={continuous.commit}
          />
        </div>
      </div>

      <div className="canvasforge-property-row canvasforge-property-row-pair">
        <div className="canvasforge-property-field">
          <label className="canvasforge-property-label"><TraitIcon kind="width" />{t('panel.canvasforge.builtin.properties.field.widthShort')}</label>
          <input
            type="number"
            aria-label={t('panel.canvasforge.builtin.properties.aria.width')}
            className="canvasforge-property-input"
            value={Math.round(layer.size.width)}
            disabled
          />
        </div>
        <div className="canvasforge-property-field">
          <label className="canvasforge-property-label"><TraitIcon kind="height" />{t('panel.canvasforge.builtin.properties.field.heightShort')}</label>
          <input
            type="number"
            aria-label={t('panel.canvasforge.builtin.properties.aria.height')}
            className="canvasforge-property-input"
            value={Math.round(layer.size.height)}
            disabled
          />
        </div>
      </div>

      <div className="canvasforge-property-row canvasforge-property-row-pair canvasforge-scale-row">
        <div className="canvasforge-property-field">
          <label className="canvasforge-property-label" htmlFor="canvasforge-scale-x"><TraitIcon kind="scale-x" />{t('panel.canvasforge.builtin.properties.field.scaleX')}</label>
          <NumberInput
            id="canvasforge-scale-x"
            aria-label={t('panel.canvasforge.builtin.properties.field.scaleX')}
            min={0.01}
            step={0.01}
            value={roundToTwo(layer.transform.scaleX)}
            onChange={(value) => updateScale('x', value)}
            onCommit={continuous.commit}
          />
        </div>
        <button type="button" className="canvasforge-scale-lock" aria-label={scaleLocked ? t('panel.canvasforge.builtin.properties.action.unlockScale') : t('panel.canvasforge.builtin.properties.action.lockScale')} onClick={() => setScaleLocked((locked) => !locked)}>
          <ScaleLockIcon locked={scaleLocked} />
        </button>
        <div className="canvasforge-property-field">
          <label className="canvasforge-property-label" htmlFor="canvasforge-scale-y"><TraitIcon kind="scale-y" />{t('panel.canvasforge.builtin.properties.field.scaleY')}</label>
          <NumberInput
            id="canvasforge-scale-y"
            aria-label={t('panel.canvasforge.builtin.properties.field.scaleY')}
            min={0.01}
            step={0.01}
            value={roundToTwo(layer.transform.scaleY)}
            onChange={(value) => updateScale('y', value)}
            onCommit={continuous.commit}
          />
        </div>
      </div>

      </section>

      <section className="canvasforge-properties-section">
        <h3 className="canvasforge-properties-section-title">{t('panel.canvasforge.builtin.properties.section.appearance')}</h3>

      <div className="canvasforge-property-row">
        <label className="canvasforge-property-label"><TraitIcon kind="opacity" />{t('panel.canvasforge.builtin.properties.field.opacity')}</label>
        <input
          type="range"
          min="0"
          max="1"
          step="0.01"
          value={layer.opacity}
          onChange={(e) => updateLayer(layer.id, 'opacity', Number(e.target.value))}
        />
        <span className="canvasforge-property-value">{Math.round(layer.opacity * 100)}%</span>
      </div>

      <div className="canvasforge-property-row">
        <label className="canvasforge-property-label"><TraitIcon kind="blend" />{t('panel.canvasforge.builtin.properties.field.blend')}</label>
        <select
          className="canvasforge-property-input"
          value={layer.blendMode}
          onChange={(e) => updateLayer(layer.id, 'blendMode', e.target.value)}
        >
          {/*
            * 选项显示中文译名。
            *
            * 原文是 CSS 的混合模式标识（multiply / screen …），只有写前端的人看得懂；
            * 用户要的是"正片叠底""滤色"这类设计软件里的通用叫法。
            */}
          {BLEND_MODES.map((mode) => (
            <option key={mode} value={mode}>{t(`editor.blend.${mode}`)}</option>
          ))}
        </select>
      </div>

      <div className="canvasforge-property-row">
        <label className="canvasforge-property-label" htmlFor="canvasforge-rotation"><TraitIcon kind="rotation" />{t('panel.canvasforge.builtin.properties.field.rotation')}</label>
        <NumberInput
          id="canvasforge-rotation"
          aria-label={t('panel.canvasforge.builtin.properties.field.rotation')}
          value={roundToTwo(layer.transform.rotation)}
          onChange={(value) => updateTransform(layer.id, 'rotation', value)}
          onCommit={continuous.commit}
        />
      </div>

      </section>

      {layer.type === 'text' && (
        <section className="canvasforge-properties-section canvasforge-text-properties">
          <h3 className="canvasforge-properties-section-title">{t('panel.canvasforge.builtin.properties.section.text')}</h3>
          <div className="canvasforge-property-row">
            <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.properties.field.content')}</label>
            <input
              aria-label={t('panel.canvasforge.builtin.properties.aria.textContent')}
              type="text"
              className="canvasforge-property-input"
              value={textDraft}
              onChange={(e) => setTextDraft(e.target.value)}
              onBlur={() => {
                if (textDraft !== layer.text) updateLayer(layer.id, 'text', textDraft)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
                if (e.key === 'Escape') {
                  setTextDraft(layer.text)
                  e.currentTarget.blur()
                }
              }}
            />
          </div>
          <div className="canvasforge-property-row">
            <label className="canvasforge-property-label" htmlFor="canvasforge-font-family">{t('panel.canvasforge.builtin.properties.field.font')}</label>
            <input
              id="canvasforge-font-family"
              aria-label={t('panel.canvasforge.builtin.properties.aria.fontFamily')}
              type="text"
              className="canvasforge-property-input"
              list="canvasforge-font-family-options"
              value={layer.fontFamily}
              // 聚焦时按需注入字体样式表：编辑器可能嵌进任意宿主页面，
              // 不能假设宿主已加载字体；幂等注入，重复聚焦不会重复请求。
              onFocus={() => { loadFonts() }}
              onChange={(e) => updateLayer(layer.id, 'fontFamily', e.target.value)}
            />
            <datalist id="canvasforge-font-family-options">
              {listFontsForUi().map((font) => (
                <option key={font.family} value={font.family}>{font.labelZh}</option>
              ))}
            </datalist>
          </div>
          <div className="canvasforge-property-row canvasforge-property-row-pair">
            <div className="canvasforge-property-field">
              <label className="canvasforge-property-label" htmlFor="canvasforge-font-size">{t('panel.canvasforge.builtin.properties.field.size')}</label>
              <NumberInput
                id="canvasforge-font-size"
                aria-label={t('panel.canvasforge.builtin.properties.aria.fontSize')}
                min={1}
                step={1}
                value={Math.round(layer.fontSize)}
                onChange={(value) => updateLayer(layer.id, 'fontSize', Math.max(1, Math.round(value)))}
                onCommit={continuous.commit}
              />
            </div>
            <div className="canvasforge-property-field">
              <label className="canvasforge-property-label" htmlFor="canvasforge-text-align">{t('panel.canvasforge.builtin.properties.field.align')}</label>
              <select
                id="canvasforge-text-align"
                aria-label={t('panel.canvasforge.builtin.properties.aria.textAlignment')}
                className="canvasforge-property-input"
                value={layer.align}
                onChange={(e) => updateLayer(layer.id, 'align', e.target.value)}
              >
                <option value="left">{t('panel.canvasforge.builtin.properties.align.left')}</option>
                <option value="center">{t('panel.canvasforge.builtin.properties.align.center')}</option>
                <option value="right">{t('panel.canvasforge.builtin.properties.align.right')}</option>
                <option value="justify">{t('panel.canvasforge.builtin.properties.align.justify')}</option>
              </select>
            </div>
          </div>
          <div className="canvasforge-property-row">
            <label className="canvasforge-property-label"><TraitIcon kind="fill" />{t('panel.canvasforge.builtin.properties.field.fill')}</label>
            <ColorWithAlpha
              id="canvasforge-text-color"
              label={t('panel.canvasforge.builtin.properties.color.textColor')}
              paint={layer.fill}
              open={openColorPickerId === layer.id}
              onOpenChange={(open) => setOpenColorPickerId(open ? layer.id : null)}
              onChange={(color) => updatePaint('fill', color)}
              onCommit={continuous.commit}
            />
          </div>
        </section>
      )}

      {layer.type === 'shape' && (
        <section className="canvasforge-properties-section canvasforge-shape-properties">
          <h3 className="canvasforge-properties-section-title">{t('panel.canvasforge.builtin.properties.section.shape')}</h3>
          <div className="canvasforge-property-row">
            <label className="canvasforge-property-label"><TraitIcon kind="fill" />{t('panel.canvasforge.builtin.properties.field.fill')}</label>
            <ColorWithAlpha
              id="canvasforge-fill-color"
              label={t('panel.canvasforge.builtin.properties.color.fillColor')}
              paint={layer.fill}
              open={openColorPickerId === layer.id + ':fill'}
              onOpenChange={(open) => setOpenColorPickerId(open ? layer.id + ':fill' : null)}
              onChange={(color) => updatePaint('fill', color)}
              onCommit={continuous.commit}
            />
          </div>
          <div className="canvasforge-property-row">
            <label className="canvasforge-property-label"><TraitIcon kind="border" />{t('panel.canvasforge.builtin.properties.field.border')}</label>
            <ColorWithAlpha
              id="canvasforge-stroke-color"
              label={t('panel.canvasforge.builtin.properties.color.borderColor')}
              paint={layer.stroke}
              open={openColorPickerId === layer.id + ':stroke'}
              onOpenChange={(open) => setOpenColorPickerId(open ? layer.id + ':stroke' : null)}
              onChange={(color) => updatePaint('stroke', color)}
              onCommit={continuous.commit}
            />
          </div>
          <div className="canvasforge-property-row">
            <label className="canvasforge-property-label" htmlFor="canvasforge-stroke-width"><TraitIcon kind="width" />{t('panel.canvasforge.builtin.properties.field.borderWidth')}</label>
            <NumberInput
              id="canvasforge-stroke-width"
              aria-label={t('panel.canvasforge.builtin.properties.aria.borderWidth')}
              min={0}
              step={0.01}
              value={roundToTwo(layer.strokeWidth ?? 0)}
              onChange={(value) => updateShapeNumber('strokeWidth', value)}
              onCommit={continuous.commit}
            />
          </div>
          <div className="canvasforge-property-row">
            <label className="canvasforge-property-label" htmlFor="canvasforge-corner-radius"><TraitIcon kind="radius" />{t('panel.canvasforge.builtin.properties.field.radius')}</label>
            <NumberInput
              id="canvasforge-corner-radius"
              aria-label={t('panel.canvasforge.builtin.properties.aria.cornerRadius')}
              min={0}
              step={0.01}
              value={roundToTwo(layer.radius ?? 0)}
              onChange={(value) => updateShapeNumber('radius', value)}
              onCommit={continuous.commit}
            />
          </div>
        </section>
      )}
    </div>
  )
}

export const propertiesPanelDefinition: PanelDefinition = {
  id: PROPERTIES_PANEL_ID,
  title: 'Properties',
  titleKey: 'panel.canvasforge.builtin.properties.title',
  component: PropertiesPanelComponent as ComponentType<PanelProps>,
  defaultDock: 'right-top',
  order: 0,
}

export const PROPERTIES_PANEL_PLUGIN_ID = 'canvasforge.builtin.properties-panel'

export function createPropertiesPanelPlugin(): import('../types.js').ReactEditorPlugin {
  return {
    id: PROPERTIES_PANEL_PLUGIN_ID,
    version: '1.0.0',
    setup(context) {
      const unregister = context.registerPanel(propertiesPanelDefinition)
      return unregister
    },
  }
}
