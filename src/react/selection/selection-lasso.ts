/**
 * Lasso Selection（CUT-03，Freehand / Polygonal）。
 *
 * 坐标纪律：**矢量草稿一律用文档坐标（float，文档像素空间）**，与缩放无关；
 * 闭合时才按当前编辑目标作用域物化：
 * - content（文档级）⇒ 文档空间 1:1 栅格化；
 * - mask（蒙版级）⇒ 蒙版资产像素空间（沿用冻结契约 `createSelectionPixelSpace`，rotation/skew 拒绝）。
 *
 * **填充规则冻结为 even-odd**（非零环绕会在自交/嵌套路径上给出不同结果）：
 * 每个像素的覆盖度 = 4×4 子像素中心落在多边形内部的个数 / 16（0–255，四舍五入）。
 * 因此：
 * - 整数对齐的矩形内部 ⇒ 255、外部 ⇒ 0；
 * - 边缘落在 0.5 上时 ⇒ 恰好 128（一侧 2/4 子像素）；
 * - 嵌套的两个矩形（内框反向）中心被覆盖两次 ⇒ 0（even-odd 的洞）。
 */
import type { EditorDocument } from '../../core/index.js'
import { createSelectionRaster, type SelectionRaster } from '../../core/selection/index.js'
import {
  createSelectionPixelSpace,
  selectionPixelUnitSize,
} from '../../core/selection/selection-coordinates.js'

export type LassoMode = 'freehand' | 'polygonal' | 'magnetic'
/** Selection 工具的交互模式（CUT-03）：套索之外的既有 marquee。 */
export type SelectionMode = 'marquee' | LassoMode | 'wand' | 'object'

export interface LassoPoint {
  readonly x: number
  readonly y: number
}

/** Freehand 采样：最小文档距离阈值（文档像素）。 */
export const MIN_LASSO_DOCUMENT_DISTANCE = 1
/**
 * Freehand 平滑：**小位移**（< `LASSO_SMOOTHING_MAX_DISTANCE` 文档像素）时新采样点取
 * "上一采样点与该原始点的中点"（2-tap 移动平均），只削弱抖动；位移较大（快速甩动/事件被合并）时
 * **直接采样原始点**，保证首尾与转折不被平滑吃掉（快速移动不丢关键点）。
 * 距离门限按**原始点**到上一采样点计算（≥ 1 文档像素才产生新采样点）。
 */
export const LASSO_SMOOTHING = 0.5
/** 位移 ≥ 该值（文档像素）时不平滑，直接采用原始点。 */
export const LASSO_SMOOTHING_MAX_DISTANCE = 3
/** 矢量草稿点数上限（超出时先 RDP 简化，仍超限则拒绝继续采样）。 */
export const MAX_LASSO_POINTS = 4096
/** RDP 简化 epsilon（文档像素）。 */
export const LASSO_RDP_EPSILON = 0.25
/** 抗锯齿超采样（4×4）。 */
export const LASSO_SUPERSAMPLE = 4

function distance(left: LassoPoint, right: LassoPoint): number {
  return Math.hypot(right.x - left.x, right.y - left.y)
}

/** 追加一个 Freehand 采样点（最小距离阈值 + 中点平滑）；不足阈值时原样返回。 */
export function appendFreehandPoint(
  points: readonly LassoPoint[],
  raw: LassoPoint,
  options: { readonly minDistance?: number; readonly smoothing?: number } = {},
): readonly LassoPoint[] {
  const minDistance = options.minDistance ?? MIN_LASSO_DOCUMENT_DISTANCE
  const smoothing = options.smoothing ?? LASSO_SMOOTHING
  const last = points[points.length - 1]
  if (!last) return [raw]
  const moved = distance(last, raw)
  if (moved < minDistance) return points
  if (points.length >= MAX_LASSO_POINTS) return points
  // 快速甩动/合并事件 ⇒ 不平滑（否则折线会明显内缩、丢掉拐点）。
  if (moved >= LASSO_SMOOTHING_MAX_DISTANCE) return [...points, raw]
  return [...points, { x: last.x + (raw.x - last.x) * smoothing, y: last.y + (raw.y - last.y) * smoothing }]
}

/** 收笔：追加精确的松手点（不能被平滑吃掉），保证首尾与指针一致。 */
export function finishFreehandLasso(points: readonly LassoPoint[], raw: LassoPoint): readonly LassoPoint[] {
  const last = points[points.length - 1]
  if (!last) return [raw]
  if (last.x === raw.x && last.y === raw.y) return points
  return [...points, raw]
}

/**
 * Ramer–Douglas–Peucker 简化（迭代实现）：保留首尾点，删除到基线距离 ≤ epsilon 的中间点。
 * epsilon 以**文档像素**计（默认 0.25）。
 */
export function simplifyPolyline(
  points: readonly LassoPoint[],
  epsilon = LASSO_RDP_EPSILON,
): readonly LassoPoint[] {
  if (points.length <= 2) return [...points]
  const keep = new Array<boolean>(points.length).fill(false)
  keep[0] = true
  keep[points.length - 1] = true
  const stack: Array<[number, number]> = [[0, points.length - 1]]
  while (stack.length > 0) {
    const [start, end] = stack.pop()!
    if (end - start < 2) continue
    const a = points[start]!
    const b = points[end]!
    const dx = b.x - a.x
    const dy = b.y - a.y
    const length = Math.hypot(dx, dy)
    let farthest = -1
    let farthestDistance = -1
    for (let index = start + 1; index < end; index += 1) {
      const point = points[index]!
      const current = length === 0
        ? Math.hypot(point.x - a.x, point.y - a.y)
        : Math.abs(dy * (point.x - a.x) - dx * (point.y - a.y)) / length
      if (current > farthestDistance) {
        farthestDistance = current
        farthest = index
      }
    }
    if (farthest >= 0 && farthestDistance > epsilon) {
      keep[farthest] = true
      stack.push([start, farthest], [farthest, end])
    }
  }
  return points.filter((_, index) => keep[index])
}

/** 多边形增加一个点；达到上限时先 RDP 简化，仍满则不再追加（保持首尾）。 */
export function appendPolygonPoint(
  points: readonly LassoPoint[],
  point: LassoPoint,
  options: { readonly maxPoints?: number; readonly epsilon?: number } = {},
): readonly LassoPoint[] {
  const maxPoints = options.maxPoints ?? MAX_LASSO_POINTS
  const epsilon = options.epsilon ?? LASSO_RDP_EPSILON
  if (points.length < maxPoints) return [...points, point]
  const simplified = simplifyPolyline(points, epsilon)
  if (simplified.length < maxPoints) return [...simplified, point]
  return points
}

/** 物化前把**文档坐标**吸附到文档像素网格（1 文档像素 = 选区 1 像素；四舍五入）。 */
export function snapLassoPointsToPixelGrid(points: readonly LassoPoint[]): readonly LassoPoint[] {
  return points.map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) }))
}

/** 闭合条件：至少 3 个点（<3 不产生覆盖度）。 */
export function canCloseLasso(points: readonly LassoPoint[]): boolean {
  return points.length >= 3
}

/** 点击首点附近闭合：容差按屏幕像素给出，调用方换算成文档距离。 */
export function isNearLassoStart(
  points: readonly LassoPoint[],
  point: LassoPoint,
  toleranceDocument: number,
): boolean {
  const first = points[0]
  if (!first) return false
  return distance(first, point) <= toleranceDocument
}

/** even-odd 点包含判定（射线法；奇数交叉 ⇒ 在内部）。 */
export function pointInPolygonEvenOdd(point: LassoPoint, points: readonly LassoPoint[]): boolean {
  if (points.length < 3) return false
  let inside = false
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index, index += 1) {
    const a = points[index]!
    const b = points[previous]!
    const crosses = (a.y > point.y) !== (b.y > point.y)
    if (!crosses) continue
    const x = ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    if (point.x < x) inside = !inside
  }
  return inside
}

/**
 * 多边形 → 覆盖度（even-odd + 4×4 超采样）。
 * `points` 已经在**目标像素空间**（文档像素或蒙版资产像素）。
 */
export function rasterizeLassoPolygon(input: {
  readonly points: readonly LassoPoint[]
  readonly width: number
  readonly height: number
  readonly supersample?: number
}): SelectionRaster {
  const { points, width, height } = input
  const supersample = input.supersample ?? LASSO_SUPERSAMPLE
  const raster = createSelectionRaster(width, height)
  if (points.length < 3) return raster
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const point of points) {
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }
  const startX = Math.max(0, Math.floor(minX))
  const startY = Math.max(0, Math.floor(minY))
  const endX = Math.min(width, Math.ceil(maxX))
  const endY = Math.min(height, Math.ceil(maxY))
  const total = supersample * supersample
  for (let y = startY; y < endY; y += 1) {
    for (let x = startX; x < endX; x += 1) {
      let insideCount = 0
      for (let sy = 0; sy < supersample; sy += 1) {
        for (let sx = 0; sx < supersample; sx += 1) {
          const sample = { x: x + (sx + 0.5) / supersample, y: y + (sy + 0.5) / supersample }
          if (pointInPolygonEvenOdd(sample, points)) insideCount += 1
        }
      }
      if (insideCount === 0) continue
      raster.coverage[y * width + x] = Math.max(0, Math.min(255, Math.round((255 * insideCount) / total)))
    }
  }
  return raster
}

/**
 * 文档点 → 图层（蒙版）资产像素空间的**浮点**映射（不夹取；裁剪交给栅格化的 bounds）。
 * 与冻结契约 `documentPointToSelectionPixel` 同一线性口径（含 flip 镜像），只是保留小数。
 */
export function documentPointsToAssetPixels(input: {
  readonly document: EditorDocument
  readonly layerId: string
  readonly assetId: string
  readonly points: readonly LassoPoint[]
}): readonly LassoPoint[] {
  const { document, layerId, assetId, points } = input
  const layer = document.layers[layerId]
  const asset = document.assets[assetId]
  if (!layer || !asset?.width || !asset?.height) return []
  const space = createSelectionPixelSpace({
    assetWidth: asset.width,
    assetHeight: asset.height,
    layer: {
      x: layer.transform.x,
      y: layer.transform.y,
      width: layer.size.width,
      height: layer.size.height,
      scaleX: layer.transform.scaleX,
      scaleY: layer.transform.scaleY,
      flipX: layer.transform.flipX,
      flipY: layer.transform.flipY,
      rotation: layer.transform.rotation,
      skewX: layer.transform.skewX,
      skewY: layer.transform.skewY,
    },
  })
  const unit = selectionPixelUnitSize(space)
  return points.map((point) => {
    const u = (point.x - space.layer.x) / (space.layer.width * Math.abs(space.layer.scaleX))
    const v = (point.y - space.layer.y) / (space.layer.height * Math.abs(space.layer.scaleY))
    const flipU = space.layer.flipX ? 1 - u : u
    const flipV = space.layer.flipY ? 1 - v : v
    void unit
    return { x: flipU * space.assetWidth, y: flipV * space.assetHeight }
  })
}

/** 文档空间物化：points 已是文档坐标 ⇒ 文档像素空间直接栅格化。 */
export function rasterizeLassoInDocumentSpace(
  document: { readonly canvas: { readonly width: number; readonly height: number } },
  points: readonly LassoPoint[],
): SelectionRaster {
  return rasterizeLassoPolygon({ points, width: document.canvas.width, height: document.canvas.height })
}

/** 蒙版/图层资产空间物化：先把文档点映射到资产像素，再在同一空间栅格化。 */
export function rasterizeLassoInAssetSpace(input: {
  readonly document: EditorDocument
  readonly layerId: string
  readonly assetId: string
  readonly points: readonly LassoPoint[]
}): SelectionRaster | undefined {
  const { document, layerId, assetId } = input
  const asset = document.assets[assetId]
  if (!asset?.width || !asset?.height) return undefined
  const mapped = documentPointsToAssetPixels(input)
  if (mapped.length !== input.points.length) return undefined
  return rasterizeLassoPolygon({ points: mapped, width: asset.width, height: asset.height })
}
