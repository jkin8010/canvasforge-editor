/**
 * Warp 网格叠层的屏幕几何（WARP-02）。
 *
 * 把 `warp-geometry.ts` 求出的**源资产像素坐标**映射成覆盖层画布的 CSS 像素坐标，
 * 并给出控制点命中测试。抽成纯函数是为了让"点哪算哪"能被单测逐点断言，
 * 而不是只能靠 E2E 截图猜。
 *
 * 坐标链固定为：源资产像素 → 图层局部像素 → 文档像素 → 屏幕（视口 pan/zoom）。
 * 这里的 `documentToScreen` 与选区覆盖层用的是**同一套** `pan + document * zoom` 约定。
 */

import type { LocalWarpDefinition, LocalWarpPoint } from '../../core/index.js'
import type { ViewportState } from '../../engine/types.js'
import { warpGridPolylines, warpPoint } from './warp-geometry.js'

/** 覆盖层画布的 CSS 像素尺寸（= 视口 CSS 尺寸，不含 DPR）。 */
export interface WarpOverlaySize {
  readonly width: number
  readonly height: number
}

/** 控制点在屏幕上的绘制结果。 */
export interface WarpControlHandle {
  readonly id: string
  readonly source: LocalWarpPoint
  readonly position: LocalWarpPoint
  readonly screen: LocalWarpPoint
}

/** 控制点命中半径（屏幕像素）：小网格点也要能点中，但不能抢走画布其它工具的操作。 */
export const WARP_HANDLE_HIT_RADIUS = 9

/** 控制点绘制半径（屏幕像素）。 */
export const WARP_HANDLE_RADIUS = 4.5

/** 文档坐标 → 屏幕坐标（与视口同一约定）。 */
export function documentToScreen(point: LocalWarpPoint, viewport: ViewportState): LocalWarpPoint {
  return {
    x: viewport.pan.x + point.x * viewport.zoom,
    y: viewport.pan.y + point.y * viewport.zoom,
  }
}

/** 屏幕坐标 → 文档坐标（拖拽时把指针位移换算回文档像素）。 */
export function screenToDocument(point: LocalWarpPoint, viewport: ViewportState): LocalWarpPoint {
  return {
    x: (point.x - viewport.pan.x) / viewport.zoom,
    y: (point.y - viewport.pan.y) / viewport.zoom,
  }
}

/**
 * 计算全部控制点的屏幕位置。
 *
 * `space === 'layer'` 时控制点在**源资产像素**坐标里，需要先经图层变换到文档空间；
 * `document-selection` 时已经是文档像素。图层变换由调用方通过 `layerToDocument` 注入，
 * 本函数不猜测旋转/缩放矩阵。
 */
export function warpControlHandles(
  definition: LocalWarpDefinition,
  viewport: ViewportState,
  layerToDocument: (point: LocalWarpPoint) => LocalWarpPoint = (point) => point,
): readonly WarpControlHandle[] {
  return definition.controlPoints.map((point) => {
    const document = layerToDocument(point.position)
    return {
      id: point.id,
      source: point.source,
      position: point.position,
      screen: documentToScreen(document, viewport),
    }
  })
}

/**
 * 命中测试：返回屏幕点下最近的控制点。
 *
 * 多个控制点重叠时取距离最近者；超出 `radius` 一律返回 `undefined`，
 * 让画布继续处理普通指针事件（不吞掉选择/移动工具的点击）。
 */
export function pickWarpControl(
  handles: readonly WarpControlHandle[],
  screen: LocalWarpPoint,
  radius = WARP_HANDLE_HIT_RADIUS,
): WarpControlHandle | undefined {
  let best: WarpControlHandle | undefined
  let bestDistanceSq = Infinity
  for (const handle of handles) {
    const dx = handle.screen.x - screen.x
    const dy = handle.screen.y - screen.y
    const distanceSq = dx * dx + dy * dy
    if (distanceSq > radius * radius) continue
    if (distanceSq < bestDistanceSq) {
      bestDistanceSq = distanceSq
      best = handle
    }
  }
  return best
}

/**
 * 网格线在屏幕上的折线（按视口缩放细分，保证弯曲处不出现折角）。
 *
 * 每个单元至少再细分 4 段：放大后单段过长会让双线性曲线看起来是折线。
 */
export function warpScreenPolylines(
  definition: LocalWarpDefinition,
  viewport: ViewportState,
  layerToDocument: (point: LocalWarpPoint) => LocalWarpPoint = (point) => point,
): { readonly horizontal: readonly (readonly LocalWarpPoint[])[]; readonly vertical: readonly (readonly LocalWarpPoint[])[] } {
  const { horizontal, vertical } = warpGridPolylines(definition, 4)
  const project = (points: readonly LocalWarpPoint[]) => points.map((point) => documentToScreen(layerToDocument(point), viewport))
  return { horizontal: horizontal.map(project), vertical: vertical.map(project) }
}

/** 把控制点拖到指定的**文档**位置，换算回该定义所在的坐标空间。 */
export function documentToLayerPoint(
  point: LocalWarpPoint,
  documentToLayer: (point: LocalWarpPoint) => LocalWarpPoint = (value) => value,
): LocalWarpPoint {
  return documentToLayer(point)
}

/** 叠层是否应当出现：只有编辑中的会话才画网格。 */
export function shouldRenderWarpOverlay(status: string): boolean {
  return status === 'editing' || status === 'applying'
}

/** 网格矩形在屏幕上的包围盒（用于判断叠层是否已完全移出视口）。 */
export function warpScreenBounds(
  definition: LocalWarpDefinition,
  viewport: ViewportState,
  layerToDocument: (point: LocalWarpPoint) => LocalWarpPoint = (point) => point,
): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  const { bounds } = definition
  const corners = [
    { x: bounds.x, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    { x: bounds.x, y: bounds.y + bounds.height },
  ].map((point) => documentToScreen(layerToDocument(warpPoint(point, definition)), viewport))
  const xs = corners.map((point) => point.x)
  const ys = corners.map((point) => point.y)
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY }
}