import type { DocumentPatch } from '../../engine/types.js'
import type { EditorDocument, Paint, ShapeLayer } from '../../core/index.js'
import type { FillSelectionBounds, FillSelectionSnapshot } from './fill-selection.js'
import { contourToPathData } from './trace-contour.js'

/**
 * 形状填充：把选区变成**可再编辑的形状图层**，而不是一张贴图。
 *
 * ## 为什么默认要这样
 *
 * 位图填充（图层 + 蒙版）画完就固化了：想改颜色得重新填一次，想改形状得重画选区。
 * 形状图层保住了「这是一块颜色」这个事实——填充色、渐变角度、描边都还能调。
 * 用户按默认填出来的东西应该能继续改，这是默认路径该有的品格。
 *
 * 前景/背景两种来源仍走原有位图实现：它们的语义是"把当前颜色盖上去"，
 * 与"造一个形状"不是同一件事。
 */
export interface ShapeFillInput {
  readonly bounds: FillSelectionBounds
  readonly paint: Paint
  /** 活动选区的蒙版快照：仅在选区不是实心矩形时才需要。 */
  readonly selectionSnapshot?: FillSelectionSnapshot | undefined
  /** 选区本身是实心矩形：用它作为形状几何，不挂蒙版。 */
  readonly rectSelection?: boolean
  /** 不规则选区的轮廓（蒙版像素坐标）：生成路径形状，不挂蒙版。 */
  readonly contour?: readonly import('./trace-contour.js').ContourPoint[]
  readonly name: string
  /** 新图层放在最上面还是最下面。 */
  readonly placement: 'foreground' | 'background'
  /** 花纹填充所需的图案图（`pattern` 类型必填）。 */
  readonly patternDataUrl?: string
  /** 图案本身的像素尺寸（决定平铺密度）。 */
  readonly patternSize?: { readonly width: number; readonly height: number }
}

/** 生成一个填充形状图层的补丁集合。 */
export function createShapeFillPatches(
  document: EditorDocument,
  input: ShapeFillInput,
): { patches: DocumentPatch[]; layerId: string } {
  const layerId = `fill-shape-${cryptoId()}`
  const maskAssetId = `${layerId}:mask`

  const layer: ShapeLayer = {
    id: layerId,
    type: 'shape',
    name: input.name,
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'source-over',
    size: { width: input.bounds.width, height: input.bounds.height },
    transform: {
      x: input.bounds.x,
      y: input.bounds.y,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      skewX: 0,
      skewY: 0,
      flipX: false,
      flipY: false,
      pivot: { x: 0.5, y: 0.5 },
    },
    // 有轮廓就是路径形状；否则退回矩形（整幅或矩形选区）。
    shape: input.contour && input.contour.length >= 3 ? 'path' : 'rectangle',
    fill: input.paint,
    ...(input.contour && input.contour.length >= 3
      // 蒙版快照已按包围盒裁剪，点本身就是图层局部坐标，无需再减原点。
      ? { pathData: contourToPathData(input.contour, 1, 0, 0) }
      : {}),
    // 矩形与路径选区都是几何本身，不需要蒙版。
    ...(input.selectionSnapshot && !input.rectSelection && !(input.contour && input.contour.length >= 3)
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

  const patternAssetId = input.paint.kind === 'pattern' ? input.paint.assetId : undefined
  const patches: DocumentPatch[] = [
    ...(patternAssetId && input.patternDataUrl
      ? [
          {
            op: 'add' as const,
            path: ['assets', patternAssetId],
            value: {
              id: patternAssetId,
              kind: 'image' as const,
              mimeType: 'image/png',
              source: { kind: 'data' as const, data: input.patternDataUrl },
              width: input.patternSize?.width ?? 8,
              height: input.patternSize?.height ?? 8,
            },
          },
        ]
      : []),
    ...(input.selectionSnapshot
      ? [
          {
            op: 'add' as const,
            path: ['assets', maskAssetId],
            value: {
              id: maskAssetId,
              kind: 'image' as const,
              mimeType: 'image/png',
              source: { kind: 'data' as const, data: input.selectionSnapshot.dataUrl },
              width: input.selectionSnapshot.width,
              height: input.selectionSnapshot.height,
            },
          },
        ]
      : []),
    { op: 'add', path: ['layers', layerId], value: layer },
    {
      op: 'replace',
      path: ['rootLayerIds'],
      value: input.placement === 'foreground'
        ? [...document.rootLayerIds, layerId]
        : [layerId, ...document.rootLayerIds],
    },
  ]

  return { patches, layerId }
}

/** 纯色填充。 */
export function solidPaint(color: string): Paint {
  return { kind: 'solid', color }
}

/**
 * 线性渐变填充。
 *
 * 用当前颜色到黑做默认渐变。`PaintStop` 目前只有 offset + color，
 * 不支持逐停靠点透明度，所以不能用"实色 → 透明"这种常见写法。
 */
export function gradientPaint(color: string, angle = 0): Paint {
  return {
    kind: 'linear-gradient',
    angle,
    stops: [
      { offset: 0, color },
      { offset: 1, color: '#000000' },
    ],
  }
}

/**
 * 径向渐变填充。
 *
 * `center` 与 `radius` 都是相对填充区域的归一化值（半径 0.5 ≈ 半个宽度），
 * 与 `radial-gradient(...)` 的 CSS 表示一致。
 */
export function radialPaint(color: string, center = { x: 0.5, y: 0.5 }, radius = 0.5): Paint {
  return {
    kind: 'radial-gradient',
    center,
    radius,
    stops: [
      { offset: 0, color },
      { offset: 1, color: '#000000' },
    ],
  }
}

/** 拖拽端点（文档坐标）。 */
export interface DragPoints {
  readonly start: { readonly x: number; readonly y: number }
  readonly end: { readonly x: number; readonly y: number }
}

/**
 * 由拖拽决定线性渐变的方向。
 *
 * 角度沿用 CSS 约定：0° 向上、90° 向右。屏幕坐标 y 轴朝下，所以取 `-dy`。
 * 拖拽距离不影响线性渐变（它铺满整个区域），只决定方向——这与 Photoshop 的
 * 线性渐变一致：拉多长都是同一条渐变，只是长度映射到 0%–100%。
 */
export function linearPaintFromDrag(color: string, points: DragPoints): Paint {
  const dx = points.end.x - points.start.x
  const dy = points.end.y - points.start.y
  const angle = (Math.atan2(dx, -dy) * 180) / Math.PI
  return {
    kind: 'linear-gradient',
    angle,
    stops: [
      { offset: 0, color },
      { offset: 1, color: '#000000' },
    ],
  }
}

/**
 * 由拖拽决定径向渐变的圆心与半径。
 *
 * 起点是圆心、终点决定半径——用户拉出的那条线就是渐变的实际跨度，
 * 这比"先填再用数值框调半径"直观得多。
 */
export function radialPaintFromDrag(
  color: string,
  points: DragPoints,
  bounds: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): Paint {
  const width = Math.max(1, bounds.width)
  const height = Math.max(1, bounds.height)
  const center = {
    x: clamp01((points.start.x - bounds.x) / width),
    y: clamp01((points.start.y - bounds.y) / height),
  }
  const distance = Math.hypot(points.end.x - points.start.x, points.end.y - points.start.y)
  const radius = Math.min(2, Math.max(0.05, distance / Math.max(width, height)))
  return {
    kind: 'radial-gradient',
    center,
    radius,
    stops: [
      { offset: 0, color },
      { offset: 1, color: '#000000' },
    ],
  }
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

/**
 * 花纹填充。
 *
 * 需要一张位图资产作为图案源。这里用一段可复现的斜纹 data URL，
 * 小到可以内联，也保证不同会话里图案一致（不依赖随机或外部资源）。
 */
export function patternPaint(color: string, assetId?: string): Paint {
  return {
    kind: 'pattern',
    assetId: assetId ?? `fill-pattern:${color.replace('#', '')}`,
    repeat: 'repeat',
    offset: { x: 0, y: 0 },
  }
}

/** 用户上传图案时使用的固定资产 id：同一文档只保留一份图案。 */
export const UPLOADED_PATTERN_ASSET_ID = 'fill-pattern:uploaded'

/** 生成斜纹图案的 PNG data URL（8×8，两色交替）。 */
export function createStripePatternDataUrl(color: string): string | null {
  if (typeof document === 'undefined') return null
  const size = 8
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.clearRect(0, 0, size, size)
  ctx.fillStyle = color
  // 两条对角色带 ⇒ 重复后形成斜纹
  ctx.beginPath()
  ctx.moveTo(0, size)
  ctx.lineTo(size / 2, 0)
  ctx.lineTo(size, 0)
  ctx.lineTo(size / 2, size)
  ctx.closePath()
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(-size / 2, size)
  ctx.lineTo(0, 0)
  ctx.lineTo(size / 2, 0)
  ctx.lineTo(0, size)
  ctx.closePath()
  ctx.fill()
  return canvas.toDataURL('image/png')
}

function cryptoId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}
