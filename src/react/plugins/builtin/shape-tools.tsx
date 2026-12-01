import { useState, type ComponentType } from 'react'
import type { ToolIconProps, ToolPresentationDefinition, ReactEditorPlugin } from '../types.js'
import { NumberInput } from '../../components/number-input.js'
import { ColorPickerWithAlpha } from '../../components/color-picker.js'
import { useEditor } from '../../editor/editor-context.js'
import { useI18n } from '../../../i18n/index.js'

function RectIcon({ active, disabled }: ToolIconProps): React.ReactNode {
  return <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" data-active={active} data-disabled={disabled}><rect x="3" y="5" width="14" height="10" stroke="currentColor" strokeWidth="1.5" fill="none" /></svg>
}
function EllipseIcon({ active, disabled }: ToolIconProps): React.ReactNode {
  return <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" data-active={active} data-disabled={disabled}><ellipse cx="10" cy="10" rx="7" ry="5" stroke="currentColor" strokeWidth="1.5" fill="none" /></svg>
}
function TriangleIcon({ active, disabled }: ToolIconProps): React.ReactNode {
  return <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" data-active={active} data-disabled={disabled}><path d="M10 4 L17 16 H3 Z" stroke="currentColor" strokeWidth="1.5" fill="none" /></svg>
}
function LineIcon({ active, disabled }: ToolIconProps): React.ReactNode {
  return <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" data-active={active} data-disabled={disabled}><path d="M3 16 L17 4" stroke="currentColor" strokeWidth="1.5" /></svg>
}
function PolygonIcon({ active, disabled }: ToolIconProps): React.ReactNode {
  return <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" data-active={active} data-disabled={disabled}><path d="M10 3 L17 8 L14.5 16 H5.5 L3 8 Z" stroke="currentColor" strokeWidth="1.5" fill="none" /></svg>
}
function TextIcon({ active, disabled }: ToolIconProps): React.ReactNode {
  return <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" data-active={active} data-disabled={disabled}><path d="M4 4 H16 M10 4 V16" stroke="currentColor" strokeWidth="1.5" /></svg>
}

function pickerParts(value: string): { color: string; alpha: number } {
  const match = value.match(/^#([\da-f]{6})([\da-f]{2})?$/i)
  return match
    ? { color: `#${match[1]}`, alpha: match[2] ? Math.round(Number.parseInt(match[2], 16) * 100 / 255) : 100 }
    : { color: '#000000', alpha: 100 }
}

/**
 * 取色器行：`id` 是**语言无关**的 DOM id 片段（locale 切换不得改变 id），
 * `label` 是已按当前 locale 解析过的显示/无障碍文案。
 */
function DrawingColor({ id, label, value, onChange }: { id: string; label: string; value: string; onChange(value: string): void }): React.ReactNode {
  const [open, setOpen] = useState(false)
  const { color, alpha } = pickerParts(value)
  return <label className="canvasforge-drawing-option"><span>{label}</span><ColorPickerWithAlpha
    id={`canvasforge-drawing-${id}`}
    label={label}
    value={color}
    alpha={alpha}
    open={open}
    onOpenChange={setOpen}
    onChange={onChange}
    onAlphaChange={(next) => onChange(`${color}${Math.round(next * 255 / 100).toString(16).padStart(2, '0')}`)}
  /></label>
}

function ShapeOptions({ toolId }: { toolId: string }): React.ReactNode {
  const { t } = useI18n()
  const { drawingStyle, setDrawingStyle } = useEditor()
  const shape = toolId.includes('rectangle') ? t('tool.canvasforge.builtin.shape-tools.rectangle') : t('tool.canvasforge.builtin.shape-tools.ellipse')
  return <div className="canvasforge-shape-tool-options" data-canvasforge-tool-options={toolId}>
    <span className="canvasforge-drawing-tool-name">{shape}</span>
    <DrawingColor id="fill" label={t('tool.canvasforge.builtin.shape-tools.fill')} value={drawingStyle.fill} onChange={(fill) => setDrawingStyle({ fill })} />
    <DrawingColor id="stroke" label={t('tool.canvasforge.builtin.shape-tools.stroke')} value={drawingStyle.stroke} onChange={(stroke) => setDrawingStyle({ stroke })} />
    <label className="canvasforge-drawing-option"><span>{t('tool.canvasforge.builtin.shape-tools.strokeWidth')}</span><NumberInput aria-label={t('tool.canvasforge.builtin.shape-tools.strokeWidthAria')} min={0} step={0.5} value={drawingStyle.strokeWidth} onChange={(strokeWidth) => setDrawingStyle({ strokeWidth })} /></label>
    <span className="canvasforge-drawing-hint">{t('tool.canvasforge.builtin.shape-tools.drawHint')}</span>
  </div>
}

function TextOptions({ toolId }: { toolId: string }): React.ReactNode {
  const { t } = useI18n()
  const { drawingStyle, setDrawingStyle } = useEditor()
  return <div className="canvasforge-shape-tool-options" data-canvasforge-tool-options={toolId}>
    <span className="canvasforge-drawing-tool-name">{t('tool.canvasforge.builtin.shape-tools.text')}</span>
    <DrawingColor id="fill" label={t('tool.canvasforge.builtin.shape-tools.fill')} value={drawingStyle.fill} onChange={(fill) => setDrawingStyle({ fill })} />
    <label className="canvasforge-drawing-option"><span>{t('tool.canvasforge.builtin.shape-tools.fontSize')}</span><NumberInput aria-label={t('tool.canvasforge.builtin.shape-tools.fontSizeAria')} min={1} value={drawingStyle.fontSize} onChange={(fontSize) => setDrawingStyle({ fontSize: Math.max(1, fontSize) })} /></label>
    <span className="canvasforge-drawing-hint">{t('tool.canvasforge.builtin.shape-tools.placeHint')}</span>
  </div>
}

export const shapeToolPresentations: ToolPresentationDefinition[] = [
  { toolId: 'canvasforge.builtin.rectangle', label: 'Rectangle', labelKey: 'tool.canvasforge.builtin.shape-tools.rectangle', icon: RectIcon as ComponentType<ToolIconProps>, order: 2, groupId: 'shape', optionsComponent: ShapeOptions as ComponentType<{ toolId: string }> },
  { toolId: 'canvasforge.builtin.ellipse', label: 'Ellipse', labelKey: 'tool.canvasforge.builtin.shape-tools.ellipse', icon: EllipseIcon as ComponentType<ToolIconProps>, order: 3, groupId: 'shape', optionsComponent: ShapeOptions as ComponentType<{ toolId: string }> },
  { toolId: 'canvasforge.builtin.triangle', label: 'Triangle', labelKey: 'tool.canvasforge.builtin.shape-tools.triangle', icon: TriangleIcon as ComponentType<ToolIconProps>, order: 4, groupId: 'shape', optionsComponent: ShapeOptions as ComponentType<{ toolId: string }> },
  { toolId: 'canvasforge.builtin.line', label: 'Line', labelKey: 'tool.canvasforge.builtin.shape-tools.line', icon: LineIcon as ComponentType<ToolIconProps>, order: 5, groupId: 'shape', optionsComponent: ShapeOptions as ComponentType<{ toolId: string }> },
  { toolId: 'canvasforge.builtin.polygon', label: 'Polygon', labelKey: 'tool.canvasforge.builtin.shape-tools.polygon', icon: PolygonIcon as ComponentType<ToolIconProps>, order: 6, groupId: 'shape', optionsComponent: ShapeOptions as ComponentType<{ toolId: string }> },
  { toolId: 'canvasforge.builtin.text', label: 'Text', labelKey: 'tool.canvasforge.builtin.shape-tools.text', icon: TextIcon as ComponentType<ToolIconProps>, order: 4, optionsComponent: TextOptions as ComponentType<{ toolId: string }> },
]

export const SHAPE_TOOLS_PLUGIN_ID = 'canvasforge.builtin.shape-tools'
export function createShapeToolsPlugin(): ReactEditorPlugin {
  return {
    id: SHAPE_TOOLS_PLUGIN_ID,
    version: '1.0.0',
    setup(context) {
      const unregisters = shapeToolPresentations.map((tool) => context.registerToolPresentation(tool))
      return () => { for (const unregister of unregisters) unregister() }
    },
  }
}
