/** CUT-06-MB-MVP：魔法笔刷的纯 ROI/prompt/过期判定。 */
import type { GuidedMattingPrompt, GuidedMattingRoi } from '../../../processor/index.js'

export type MagicBrushKind = 'foreground' | 'background'

export interface MagicBrushStroke {
  readonly kind: MagicBrushKind
  readonly radius: number
  readonly points: readonly { readonly x: number; readonly y: number }[]
}

export interface MagicBrushRequestIdentity {
  readonly documentId: string
  readonly layerId: string
  readonly sessionRevision: number
  readonly token: number
}

/** ROI = 所有笔画点 bbox + padding（含笔刷半径），clamp 到源图。 */
export function magicBrushRoi(
  strokes: readonly MagicBrushStroke[],
  width: number,
  height: number,
  padding = 24,
): GuidedMattingRoi | undefined {
  const points = strokes.flatMap((stroke) => stroke.points)
  if (points.length === 0 || width <= 0 || height <= 0) return undefined
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const stroke of strokes) {
    const radius = Math.max(0, stroke.radius)
    for (const point of stroke.points) {
      minX = Math.min(minX, point.x - radius)
      minY = Math.min(minY, point.y - radius)
      maxX = Math.max(maxX, point.x + radius)
      maxY = Math.max(maxY, point.y + radius)
    }
  }
  const pad = Math.max(0, padding)
  const x0 = Math.max(0, Math.floor(minX - pad))
  const y0 = Math.max(0, Math.floor(minY - pad))
  const x1 = Math.min(width, Math.ceil(maxX + pad))
  const y1 = Math.min(height, Math.ceil(maxY + pad))
  if (x1 <= x0 || y1 <= y0) return undefined
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

export function magicBrushPrompts(strokes: readonly MagicBrushStroke[]): GuidedMattingPrompt[] {
  return strokes
    .filter((stroke) => stroke.points.length > 0)
    .map((stroke) => ({
      kind: stroke.kind,
      geometry: { kind: 'stroke' as const, points: stroke.points.map((point) => ({ x: point.x, y: point.y })) },
    }))
}

export function isMagicBrushRequestCurrent(
  request: MagicBrushRequestIdentity,
  current: Omit<MagicBrushRequestIdentity, 'token'>,
): boolean {
  return request.documentId === current.documentId
    && request.layerId === current.layerId
    && request.sessionRevision === current.sessionRevision
}

/** EDGE-REFINE-01：边缘笔刷 edge band 映射到 guided-matting unknownBandRadius。 */
export function edgeRefineUnknownBand(edgeBand: number): number {
  if (!Number.isFinite(edgeBand)) return 4
  return Math.max(1, Math.min(16, Math.round(edgeBand)))
}
