import type { SelectionRaster } from '../../core/selection/index.js'
import { checkSelectionResultFreshness, type SelectionComputeTarget } from '../../core/selection/selection-freshness.js'

/** SELECTION-REFINE-01：Selection 阶段 Refine Edge 的临时作用域（不写 Mask/主文档）。 */
export interface SelectionRefineSession {
  readonly token: number
  readonly documentId: string
  readonly layerId: string
  readonly sourceAssetId: string
  readonly selectionAssetId: string
  readonly sourceRevision: string
  /** 进入会话时的文档空间选区覆盖度；预览/取消期间原选区资产不变。 */
  readonly baseCoverage: SelectionRaster
}

export interface SelectionRefineCurrent {
  readonly token: number
  readonly documentId: string
  readonly layerId: string
  readonly sourceAssetId: string
  readonly sourceRevision: string
}

export function isSelectionRefineSessionCurrent(
  session: SelectionRefineSession,
  current: SelectionRefineCurrent,
): boolean {
  if (session.token !== current.token) return false
  const target: SelectionComputeTarget = {
    requestId: String(session.token),
    documentId: session.documentId,
    layerId: session.layerId,
    sourceAssetId: session.sourceAssetId,
    sourceRevision: session.sourceRevision,
  }
  const next: SelectionComputeTarget = {
    requestId: String(current.token),
    documentId: current.documentId,
    layerId: current.layerId,
    sourceAssetId: current.sourceAssetId,
    sourceRevision: current.sourceRevision,
  }
  return checkSelectionResultFreshness(target, next).accepted
}
