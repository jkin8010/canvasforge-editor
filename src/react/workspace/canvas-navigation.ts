import type { Point, ViewportState } from '../../engine/types.js'

export interface ViewportSize {
  width: number
  height: number
}

export interface DocumentSize {
  width: number
  height: number
}

export interface ViewportInsets {
  left?: number
  right?: number
  top?: number
  bottom?: number
}

export const MIN_ZOOM = 0.05
export const MAX_ZOOM = 32

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
}

export function documentToScreen(viewport: ViewportState, point: Point): Point {
  return {
    x: point.x * viewport.zoom + viewport.pan.x,
    y: point.y * viewport.zoom + viewport.pan.y,
  }
}

export function screenToDocument(viewport: ViewportState, point: Point): Point {
  return {
    x: (point.x - viewport.pan.x) / viewport.zoom,
    y: (point.y - viewport.pan.y) / viewport.zoom,
  }
}

export function zoomAtPoint(
  viewport: ViewportState,
  screenPoint: Point,
  nextZoom: number,
): ViewportState {
  const zoom = clampZoom(nextZoom)
  const documentPoint = screenToDocument(viewport, screenPoint)
  return {
    zoom,
    pan: {
      x: screenPoint.x - documentPoint.x * zoom,
      y: screenPoint.y - documentPoint.y * zoom,
    },
  }
}

export function fitDocument(
  document: DocumentSize,
  viewport: ViewportSize,
  padding = 24,
  insets: ViewportInsets = {},
): ViewportState {
  const left = Math.max(0, insets.left ?? 0)
  const right = Math.max(0, insets.right ?? 0)
  const top = Math.max(0, insets.top ?? 0)
  const bottom = Math.max(0, insets.bottom ?? 0)
  const contentWidth = Math.max(1, viewport.width - left - right)
  const contentHeight = Math.max(1, viewport.height - top - bottom)
  const availableWidth = Math.max(1, contentWidth - padding * 2)
  const availableHeight = Math.max(1, contentHeight - padding * 2)
  const zoom = clampZoom(Math.min(
    availableWidth / document.width,
    availableHeight / document.height,
  ))
  return {
    zoom,
    pan: {
      x: left + (contentWidth - document.width * zoom) / 2,
      y: top + (contentHeight - document.height * zoom) / 2,
    },
  }
}

export function isFiniteViewport(viewport: ViewportState): boolean {
  return Number.isFinite(viewport.zoom)
    && Number.isFinite(viewport.pan.x)
    && Number.isFinite(viewport.pan.y)
}

