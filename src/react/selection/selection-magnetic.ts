/**
 * SEL-MAGNETIC-01：磁吸套索的纯函数核心。
 *
 * 文档坐标纪律与 freehand/polygonal 一致：只输出文档像素坐标，不感知 zoom；
 * 边缘图从**文档空间合成图**构建，按 document revision 由调用方缓存。
 */
import { appendFreehandPoint, type LassoPoint } from './selection-lasso.js'
import type { RgbaImage } from './selection-wand.js'

/** 默认吸附半径（文档像素）。 */
export const MAGNETIC_RADIUS = 12
/** 低于该梯度的边缘不吸附。 */
export const MAGNETIC_MIN_STRENGTH = 24

export interface MagneticEdgeMap {
  readonly width: number
  readonly height: number
  /** 0–255 梯度强度；透明像素为 0。 */
  readonly strength: Uint8Array
}

function luma(data: ArrayLike<number>, offset: number): number {
  return 0.299 * data[offset]! + 0.587 * data[offset + 1]! + 0.114 * data[offset + 2]!
}

/**
 * 灰度 + Sobel 梯度幅值，忽略 alpha=0 区域（这些像素强度固定为 0）。
 * 边界像素同样为 0，避免越界采样造成假边缘。
 */
export function buildMagneticEdgeMap(image: RgbaImage): MagneticEdgeMap {
  const { width, height, data } = image
  const strength = new Uint8Array(width * height)
  if (width < 3 || height < 3 || data.length < width * height * 4) return { width, height, strength }
  const gray = new Float32Array(width * height)
  for (let index = 0; index < gray.length; index += 1) gray[index] = luma(data, index * 4)
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x
      if (data[index * 4 + 3] === 0) continue
      const topLeft = gray[(y - 1) * width + (x - 1)]!
      const top = gray[(y - 1) * width + x]!
      const topRight = gray[(y - 1) * width + (x + 1)]!
      const left = gray[y * width + (x - 1)]!
      const right = gray[y * width + (x + 1)]!
      const bottomLeft = gray[(y + 1) * width + (x - 1)]!
      const bottom = gray[(y + 1) * width + x]!
      const bottomRight = gray[(y + 1) * width + (x + 1)]!
      const gx = (topRight + 2 * right + bottomRight) - (topLeft + 2 * left + bottomLeft)
      const gy = (bottomLeft + 2 * bottom + bottomRight) - (topLeft + 2 * top + topRight)
      strength[index] = Math.min(255, Math.round(Math.hypot(gx, gy)))
    }
  }
  return { width, height, strength }
}

/**
 * 在 radius 邻域寻找最强边缘；低于 minStrength 或无边缘时原样返回。
 * 平局按"距离更近 → y 更小 → x 更小"的确定性顺序，保证同一输入同一输出。
 */
export function snapMagneticPoint(
  edgeMap: MagneticEdgeMap,
  point: LassoPoint,
  options: { readonly radius?: number; readonly minStrength?: number } = {},
): LassoPoint {
  const radius = Math.max(0, Math.floor(options.radius ?? MAGNETIC_RADIUS))
  const minStrength = options.minStrength ?? MAGNETIC_MIN_STRENGTH
  const centerX = Math.round(point.x)
  const centerY = Math.round(point.y)
  if (!Number.isFinite(centerX) || !Number.isFinite(centerY)) return point
  if (centerX < 0 || centerY < 0 || centerX >= edgeMap.width || centerY >= edgeMap.height) return point
  let bestX = centerX
  let bestY = centerY
  let bestStrength = -1
  let bestDistance = Number.POSITIVE_INFINITY
  for (let y = centerY - radius; y <= centerY + radius; y += 1) {
    if (y < 0 || y >= edgeMap.height) continue
    for (let x = centerX - radius; x <= centerX + radius; x += 1) {
      if (x < 0 || x >= edgeMap.width) continue
      const current = edgeMap.strength[y * edgeMap.width + x]!
      const distance = (x - centerX) * (x - centerX) + (y - centerY) * (y - centerY)
      if (current > bestStrength || (current === bestStrength && distance < bestDistance)) {
        bestStrength = current
        bestDistance = distance
        bestX = x
        bestY = y
      }
    }
  }
  if (bestStrength < minStrength) return point
  if (bestX === centerX && bestY === centerY) return point
  return { x: bestX, y: bestY }
}

/** 磁吸采样：先吸附，再复用 freehand 的最小距离/平滑规则。 */
export function magneticDraftPoints(
  points: readonly LassoPoint[],
  raw: LassoPoint,
  edgeMap: MagneticEdgeMap,
  options: { readonly radius?: number; readonly minStrength?: number; readonly minDistance?: number; readonly smoothing?: number } = {},
): readonly LassoPoint[] {
  const snapped = snapMagneticPoint(edgeMap, raw, options)
  return appendFreehandPoint(points, snapped, options)
}
