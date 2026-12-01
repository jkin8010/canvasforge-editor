import type { EditorDocument, ImageLayer } from '../../core/index.js'
import type { FillSelectionBounds } from './fill-selection.js'
import type { DocumentPatch } from '../../engine/types.js'

/**
 * CUT-07-FILL-01：前景/背景填充的纯文档补丁构造。
 *
 * - 新建 1×1 纯色 PNG 资产 + 覆盖整幅画布的 image 图层（单位 transform）；
 * - 文档级选区（`${documentId}:selection` coverage 资产）存在时作为图层蒙版（灰度覆盖度）；
 * - foreground 追加到 `rootLayerIds` 末尾（最上层）；background `unshift` 到最前（最底层）；
 * - 只产出 asset/layer/rootLayerIds 三类补丁，一次 `applyPatches` = 一笔 History；
 *   不改其它图层/资产/蒙版，不写选区。
 */
export type FillPlacement = 'foreground' | 'background'

export interface FillInput {
  readonly color: string
  /** 旧纯色字段（兼容）；与 paintDataUrl 二选一。 */
  readonly colorDataUrl?: string
  /** 任意合法 PNG paint data URL（纯色或渐变）；优先于 colorDataUrl。 */
  readonly paintDataUrl?: string
  readonly placement: FillPlacement
  /** 测试/确定性注入；缺省用 crypto.randomUUID（或时间戳兜底）生成。 */
  readonly layerId?: string
  /**
   * 当前是否存在**活动**的文档级选区（`confirmedSelection.scope === 'document'`）。
   * FILL-SELECTION-LIFECYCLE：只凭覆盖度资产存在无法区分"已取消选区/裁切后的旧资产"，
   * 必须由调用方传入活动状态；无活动选区时一律整幅填充。
   */
  readonly selectionActive: boolean
  /**
   * 活动选区的**物化快照**（`resolveFillSelectionSnapshot` 生成；raster/composite 均可）。
   * 填充层只引用该快照，绝不引用可被后续选区替换的共享资产。
   */
  readonly selectionSnapshot?: { readonly dataUrl: string; readonly width: number; readonly height: number }
  /** FILL-BOUNDS-01：有选区时填充资产/图层贴合的文档空间包围盒；缺省整幅画布。 */
  readonly bounds?: FillSelectionBounds
}

export type FillFailureReason = 'invalid' | 'no-selection-asset'

export interface FillSuccess {
  readonly applied: true
  readonly patches: readonly DocumentPatch[]
  readonly layerId: string
  readonly assetId: string
  readonly selectionAssetId?: string
}

export interface FillFailure {
  readonly applied: false
  readonly reason: FillFailureReason
}

export type FillResult = FillSuccess | FillFailure

const NAMED_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  gray: '#808080',
  grey: '#808080',
  orange: '#ffa500',
  purple: '#800080',
  transparent: '#000000',
}

/**
 * 校验并归一化 CSS 颜色（`#rgb` / `#rrggbb` / `rgb()` / `rgba()` / 常用 SVG 颜色名）。
 * 非法返回 null。UI 的 `input[type=color]` 总产出 `#rrggbb`；这里兼容手工/测试输入。
 */
export function normalizeFillColor(value: string): string | null {
  const trimmed = value.trim().toLowerCase()
  if (!trimmed) return null
  if (Object.prototype.hasOwnProperty.call(NAMED_COLORS, trimmed)) return NAMED_COLORS[trimmed]!
  const hex = trimmed.startsWith('#') ? trimmed.slice(1) : null
  if (hex && (hex.length === 3 || hex.length === 6) && /^[0-9a-f]+$/.test(hex)) {
    return `#${hex.length === 3 ? hex.split('').map((digit) => `${digit}${digit}`).join('') : hex}`
  }
  const rgb = trimmed.match(/^rgba?\(\s*([^)]+)\)$/)
  if (rgb) {
    const parts = rgb[1]!.split(',').map((part) => Number.parseFloat(part.trim()))
    if (parts.length >= 3 && parts.slice(0, 3).every((part) => Number.isFinite(part) && part >= 0 && part <= 255)) {
      return `#${parts.slice(0, 3).map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`
    }
  }
  return null
}

/** 校验任意 PNG paint data URL（纯色/渐变都走同一填充契约）。 */
export function isValidPngPaintDataUrl(value: string): boolean {
  return /^data:image\/png;base64,[a-z0-9+/=]+$/i.test(value.trim())
}

/** 旧名兼容：纯色/渐变均使用 PNG data URL。 */
export function isValidSolidColorDataUrl(value: string): boolean {
  return isValidPngPaintDataUrl(value)
}

function createLayerId(document: EditorDocument, placement: FillPlacement): string {
  const suffix = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Object.keys(document.layers).length}`
  return `fill:${placement}:${suffix}`
}

export function createFillPatches(document: EditorDocument, input: FillInput): FillResult {
  const color = normalizeFillColor(input.color)
  const paintDataUrl = input.paintDataUrl ?? input.colorDataUrl ?? ''
  if (!color || !isValidPngPaintDataUrl(paintDataUrl)) return { applied: false, reason: 'invalid' }
    // FILL-SELECTION-LIFECYCLE / FILL-COMPOSITE：只有**活动**选区才应用蒙版，且只使用
    // 调用方物化的快照（raster 或 composite 均可）；快照尺寸必须与画布一致。
    const selection = input.selectionActive ? input.selectionSnapshot : undefined
    const canvasBounds: FillSelectionBounds = {
      x: 0,
      y: 0,
      width: Math.max(1, Math.round(document.canvas.width)),
      height: Math.max(1, Math.round(document.canvas.height)),
    }
    const bounds = input.selectionActive ? (input.bounds ?? canvasBounds) : canvasBounds
    if (input.selectionActive) {
      if (
        !selection
        || !selection.dataUrl
        || selection.width !== bounds.width
        || selection.height !== bounds.height
      ) {
        return { applied: false, reason: 'no-selection-asset' }
    }
    }

  const layerId = input.layerId ?? createLayerId(document, input.placement)
  const assetId = `fill:${layerId}`
  const maskAssetId = `fill:${layerId}:mask`
  // FILL-ASSET-SIZE：纯色资产按**画布尺寸**生成（PNG 压缩后很小），避免 Leafer 对 1×1 位图
  // 放大走占位/低分辨率路径，也避免在资产契约外增加自定义字段；导出/合成按同一资产自然工作。
  const assetWidth = Math.max(1, Math.round(bounds.width))
  const assetHeight = Math.max(1, Math.round(bounds.height))
  const layer: ImageLayer = {
    id: layerId,
    type: 'image',
    name: input.placement === 'foreground' ? 'Fill foreground' : 'Fill background',
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'source-over',
    size: { width: bounds.width, height: bounds.height },
    transform: {
      x: bounds.x,
      y: bounds.y,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      skewX: 0,
      skewY: 0,
      flipX: false,
      flipY: false,
      pivot: { x: 0.5, y: 0.5 },
    },
    assetId,
    ...(selection
      ? {
          mask: {
            id: `${layerId}:mask`,
            assetId: maskAssetId,
            inverted: false,
            mode: 'luminance' as const,
            linked: true,
            enabled: true,
        },
        }
      : {}),
  }
  const rootLayerIds = input.placement === 'foreground'
    ? [...document.rootLayerIds, layerId]
    : [layerId, ...document.rootLayerIds]
  const patches: DocumentPatch[] = [
    {
      op: 'add',
      path: ['assets', assetId],
      value: {
        id: assetId,
        kind: 'image',
        mimeType: 'image/png',
        source: { kind: 'data', data: paintDataUrl },
        width: assetWidth,
        height: assetHeight,
      },
    },
    ...(selection
      ? [{
          op: 'add' as const,
          path: ['assets', maskAssetId],
          value: {
            id: maskAssetId,
            kind: 'image',
            mimeType: 'image/png',
            source: { kind: 'data' as const, data: selection.dataUrl },
            width: bounds.width,
            height: bounds.height,
          },
        }]
      : []),
    { op: 'add', path: ['layers', layerId], value: layer },
    { op: 'replace', path: ['rootLayerIds'], value: rootLayerIds },
  ]
  return {
    applied: true,
    patches,
    layerId,
    assetId,
    ...(selection ? { selectionAssetId: maskAssetId } : {}),
  }
}

/** UI 辅助：生成 1×1 纯色 PNG data URL（使用浏览器 canvas；纯函数本身不依赖 DOM）。 */
export function createSolidColorDataUrl(color: string, width: number, height: number): string | null {
  const normalized = normalizeFillColor(color)
  if (!normalized || typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  const context = canvas.getContext('2d')
  if (!context) return null
  context.fillStyle = normalized
  context.fillRect(0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/png')
}
