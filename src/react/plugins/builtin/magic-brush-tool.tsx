import { useEffect, useSyncExternalStore, type ComponentType } from 'react'

import { useI18n } from '../../../i18n/index.js'
import type { ToolIconProps, ToolOptionsProps, ToolPresentationDefinition } from '../types.js'
import {
  getMagicBrushConfig,
  requestMagicBrushAction,
  subscribeMagicBrush,
  updateMagicBrush,
} from './magic-brush-state.js'
import { useBrushHost } from './magic-brush-host.js'

/**
 * 魔法笔刷 与 边缘精修：两个**独立工具**。
 *
 * ## 为什么分开
 *
 * 它们是两种不同的判定：魔法笔刷按你涂抹的笔画重算前景/背景边界（保留或删除），
 * 边缘精修针对毛发这类软边单独处理。合成一个工具再给个开关，等于让用户
 * 先选工具再选模式，多一层心智负担。
 *
 * 参数放在顶部参数栏：工具条只负责"选哪个工具"，参数栏负责"这个工具调什么"。
 */

export const MAGIC_BRUSH_TOOL_ID = 'canvasforge.builtin.magic-brush'
export const EDGE_REFINE_TOOL_ID = 'canvasforge.builtin.edge-refine'

function MagicBrushIcon({ active, disabled }: ToolIconProps): React.ReactNode {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-active={active} data-disabled={disabled}>
      <path d="M15 4 20 9 11 18H6v-5l9-9Z" />
      <path d="M4 20h16" />
    </svg>
  )
}

function EdgeRefineIcon({ active, disabled }: ToolIconProps): React.ReactNode {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-active={active} data-disabled={disabled}>
      <path d="M4 16c4-8 12-8 16 0" />
      <path d="M4 20h16" strokeDasharray="2 3" />
      <circle cx="12" cy="9" r="1.6" />
    </svg>
  )
}

/** 让参数栏接管涂抹开关：挂载即启用对应模式，卸载即关闭。 */
function useBrushTool(tool: 'magic' | 'edge'): void {
  const host = useBrushHost()
  useEffect(() => {
    updateMagicBrush(host, { enabled: true, tool })
    return () => updateMagicBrush(host, { enabled: false })
  }, [host, tool])
}

/** 保留 / 删除：同一个动作的两个方向。 */
function KindSegment(): React.ReactNode {
  const { t } = useI18n()
  const host = useBrushHost()
  const config = useSyncExternalStore(
    (onChange) => subscribeMagicBrush(host, onChange),
    () => getMagicBrushConfig(host),
    () => getMagicBrushConfig(host),
  )
  return (
    <span className="canvasforge-segment" role="radiogroup" aria-label={t('panel.canvasforge.builtin.layers.editor.magicBrush.kind')}>
      {(['foreground', 'background'] as const).map((kind) => (
        <button
          key={kind}
          type="button"
          role="radio"
          aria-checked={config.kind === kind}
          data-active={config.kind === kind}
          data-canvasforge-brush-kind={kind}
          onClick={() => updateMagicBrush(host, { kind })}
        >
          {t(kind === 'foreground'
            ? 'panel.canvasforge.builtin.layers.editor.magicBrush.keep'
            : 'panel.canvasforge.builtin.layers.editor.magicBrush.remove')}
        </button>
      ))}
    </span>
  )
}

/** 半径 / 边缘带 / 软硬：三个滑杆，统一窄标签 + 数值。 */
function SliderField({ label, value, min, max, step, onChange, name }: {
  label: string
  value: number
  min: number
  max: number
  step: number
  onChange(next: number): void
  name: string
}): React.ReactNode {
  return (
    <label className="canvasforge-brush-slider">
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        data-canvasforge-brush-slider={name}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <output>{value}</output>
    </label>
  )
}

function BrushStatus(): React.ReactNode {
  const { t } = useI18n()
  const host = useBrushHost()
  const config = useSyncExternalStore(
    (onChange) => subscribeMagicBrush(host, onChange),
    () => getMagicBrushConfig(host),
    () => getMagicBrushConfig(host),
  )
  const { runtime } = config
  const text = runtime.unavailable
    ? t('panel.canvasforge.builtin.layers.editor.magicBrush.unavailable')
    : runtime.solving
      ? t('panel.canvasforge.builtin.layers.editor.magicBrush.solving')
      : runtime.error
        ? runtime.error
        : runtime.hasPreview
          ? t('panel.canvasforge.builtin.layers.editor.magicBrush.previewReady')
          : t('panel.canvasforge.builtin.layers.editor.magicBrush.hint')
  return <span className="canvasforge-context-options-text" data-canvasforge-brush-status>{text}</span>
}

function MagicBrushOptions({ toolId }: ToolOptionsProps): React.ReactNode {
  const { t } = useI18n()
  useBrushTool('magic')
  const host = useBrushHost()
  const config = useSyncExternalStore(
    (onChange) => subscribeMagicBrush(host, onChange),
    () => getMagicBrushConfig(host),
    () => getMagicBrushConfig(host),
  )
  return (
    <span className="canvasforge-brush-options" data-tool-id={toolId}>
      <KindSegment />
      <SliderField
        name="radius"
        label={t('panel.canvasforge.builtin.layers.editor.magicBrush.radius')}
        value={config.radius}
        min={4}
        max={128}
        step={4}
        onChange={(radius) => updateMagicBrush(host, { radius })}
      />
      <BrushStatus />
      {/* 动作按钮不放进参数栏：宿主底部已有 还原/不保存/保存，重复入口只会让人犹豫。 */}
    </span>
  )
}

function EdgeRefineOptions({ toolId }: ToolOptionsProps): React.ReactNode {
  const { t } = useI18n()
  useBrushTool('edge')
  const host = useBrushHost()
  const config = useSyncExternalStore(
    (onChange) => subscribeMagicBrush(host, onChange),
    () => getMagicBrushConfig(host),
    () => getMagicBrushConfig(host),
  )
  return (
    <span className="canvasforge-brush-options" data-tool-id={toolId}>
      <KindSegment />
      <SliderField name="radius" label={t('panel.canvasforge.builtin.layers.editor.edgeRefine.radius')} value={config.radius} min={4} max={128} step={4} onChange={(radius) => updateMagicBrush(host, { radius })} />
      <SliderField name="edgeBand" label={t('panel.canvasforge.builtin.layers.editor.edgeRefine.edgeBand')} value={config.edgeBand} min={1} max={16} step={1} onChange={(edgeBand) => updateMagicBrush(host, { edgeBand })} />
      <SliderField name="softness" label={t('panel.canvasforge.builtin.layers.editor.edgeRefine.softness')} value={config.softness} min={0} max={100} step={5} onChange={(softness) => updateMagicBrush(host, { softness })} />
      <label className="canvasforge-brush-select">
        <span>{t('panel.canvasforge.builtin.layers.editor.edgeRefine.preview')}</span>
        <select
          data-canvasforge-edge-refine-preview
          value={config.previewMode}
          onChange={(event) => updateMagicBrush(host, { previewMode: event.target.value as typeof config.previewMode })}
        >
          <option value="overlay">{t('panel.canvasforge.builtin.layers.editor.edgeRefine.previewOverlay')}</option>
          <option value="black-white">{t('panel.canvasforge.builtin.layers.editor.edgeRefine.previewBlackWhite')}</option>
          <option value="transparent">{t('panel.canvasforge.builtin.layers.editor.edgeRefine.previewTransparent')}</option>
          <option value="onion-skin">{t('panel.canvasforge.builtin.layers.editor.edgeRefine.previewOnionSkin')}</option>
        </select>
      </label>
      <label className="canvasforge-brush-toggle">
        <input
          type="checkbox"
          data-canvasforge-edge-decontaminate
          checked={config.decontaminateEnabled}
          onChange={(event) => updateMagicBrush(host, { decontaminateEnabled: event.target.checked })}
        />
        <span>{t('panel.canvasforge.builtin.layers.editor.edgeRefine.decontaminate')}</span>
      </label>
      {config.decontaminateEnabled && (
        <>
          <input
            type="color"
            data-canvasforge-edge-decontaminate-color
            aria-label={t('panel.canvasforge.builtin.layers.editor.edgeRefine.decontaminateColor')}
            value={config.decontaminateColor}
            onChange={(event) => updateMagicBrush(host, { decontaminateColor: event.target.value })}
          />
          <label className="canvasforge-brush-slider">
            <span>{t('panel.canvasforge.builtin.layers.editor.edgeRefine.decontaminateStrength')}</span>
            <input
              type="range"
              data-canvasforge-edge-decontaminate-strength
              min={0}
              max={1}
              step={0.05}
              value={config.decontaminateStrength}
              onChange={(event) => updateMagicBrush(host, { decontaminateStrength: Number(event.target.value) })}
            />
            <output>{config.decontaminateStrength}</output>
          </label>
        </>
      )}
      <BrushStatus />
    </span>
  )
}

export const magicBrushToolPresentation: ToolPresentationDefinition = {
  toolId: MAGIC_BRUSH_TOOL_ID,
  label: 'Magic brush',
  labelKey: 'tool.canvasforge.builtin.magicBrush.label',
  icon: MagicBrushIcon as ComponentType<ToolIconProps>,
  order: 4,
  optionsComponent: MagicBrushOptions as ComponentType<ToolOptionsProps>,
}

export const edgeRefineToolPresentation: ToolPresentationDefinition = {
  toolId: EDGE_REFINE_TOOL_ID,
  label: 'Edge refine',
  labelKey: 'tool.canvasforge.builtin.edgeRefine.label',
  icon: EdgeRefineIcon as ComponentType<ToolIconProps>,
  order: 5,
  optionsComponent: EdgeRefineOptions as ComponentType<ToolOptionsProps>,
}

export function createMagicBrushToolPlugin(): import('../types.js').ReactEditorPlugin {
  return {
    id: 'canvasforge.builtin.magic-brush-tool',
    version: '1.0.0',
    setup(context) {
      const unregisterMagic = context.registerToolPresentation(magicBrushToolPresentation)
      const unregisterEdge = context.registerToolPresentation(edgeRefineToolPresentation)
      return () => {
        unregisterMagic()
        unregisterEdge()
      }
    },
  }
}
