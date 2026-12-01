/**
 * Warp 会话的副作用编排（WARP-02 集成层）。
 *
 * `warp-session.ts` 只管状态；这里负责"真正会碰外部世界"的那几件事：
 * 从当前文档/图层建立草稿、把草稿提交给 Processor、以及在文档/图层变化时让草稿作废。
 *
 * 拆出来的原因（也是可测性的关键）：Provider 里的 `useEffect`/`useCallback` 一旦变长，
 * 就只能靠 E2E 验证；把这些判断写成**接收快照、返回动作**的纯函数，就能用单测逐条断言
 * "切文档会作废、源资产变了会作废、锁定图层不能进入"。
 */

import type { EditorDocument, LocalWarpDefinition, LocalWarpPoint } from '../../core/index.js'
import { createLocalWarpDefinition } from '../../core/index.js'
import type { WarpSessionIdentity, WarpSessionState } from './warp-session.js'

/** 进入 Warp 的前置条件检查结果。 */
export type WarpEntryCheck =
  | { readonly ok: true; readonly identity: WarpSessionIdentity; readonly draft: LocalWarpDefinition }
  | { readonly ok: false; readonly reason: WarpEntryReason }

/** 无法进入 Warp 的原因（UI 据此给出可感知提示，不静默失败）。 */
export type WarpEntryReason =
  | 'noLayer'
  | 'notImage'
  | 'locked'
  | 'noAsset'
  | 'noDimension'
  | 'svgSource'

/** 默认网格密度：3×3 个顶点（= 2×2 个可拖拽单元格）。 */
export const DEFAULT_WARP_COLUMNS = 3
export const DEFAULT_WARP_ROWS = 3

/**
 * 检查当前选区/图层能否进入 Warp，可以则给出初始草稿。
 *
 * 只接受**位图**图层：Warp 要重采样像素，矢量/文字图层需要先栅格化，
 * 那是另一个产品决策，不在本卡范围内 —— 这里显式拒绝而不是偷偷栅格化。
 */
export function createWarpEntry(
  document: EditorDocument,
  layerId: string | null | undefined,
  options: { columns?: number; rows?: number } = {},
): WarpEntryCheck {
  const candidateIds = [layerId].filter((id): id is string => typeof id === 'string')
  const layer = candidateIds.map((id) => document.layers[id]).find((value) => value !== undefined)
  if (!layer) return { ok: false, reason: 'noLayer' }
  if (layer.type !== 'image') return { ok: false, reason: 'notImage' }
  if (layer.locked === true) return { ok: false, reason: 'locked' }

  const asset = document.assets[layer.assetId]
  if (!asset) return { ok: false, reason: 'noAsset' }
  // 尺寸是资产元数据里的可选项；没有宽高就无法建立像素网格，必须显式拒绝而不猜 0。
  const assetWidth = asset.width
  const assetHeight = asset.height
  if (!(typeof assetWidth === 'number' && assetWidth > 0 && typeof assetHeight === 'number' && assetHeight > 0)) {
    return { ok: false, reason: 'noDimension' }
  }
  // SVG 需要先栅格化才能逐像素重采样；拒绝并让调用方提示，不做隐式转换。
  if (asset.mimeType === 'image/svg+xml') return { ok: false, reason: 'svgSource' }

  const columns = options.columns ?? DEFAULT_WARP_COLUMNS
  const rows = options.rows ?? DEFAULT_WARP_ROWS
  // 网格必须铺满**源资产像素空间**（不是图层在文档里的显示尺寸）：Rust 侧按源 PNG 像素
  // 采样，若用图层 size 会得到一个超出源图的网格，直接被 GRID_OUT_OF_BOUNDS 拒绝。
  const controlPoints = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const source = {
        x: (column / (columns - 1)) * assetWidth,
        y: (row / (rows - 1)) * assetHeight,
      }
      controlPoints.push({ id: `grid:${column}:${row}`, column, row, source })
    }
  }

  const draft = createLocalWarpDefinition({
    sourceAssetId: layer.assetId,
    sourceRevision: asset.checksum ?? '',
    documentId: document.id,
    layerId: layer.id,
    space: 'layer',
    bounds: { x: 0, y: 0, width: assetWidth, height: assetHeight },
    columns,
    rows,
    controlPoints,
    baseRevision: String(document.metadata.revision ?? 0),
  })

  return {
    ok: true,
    identity: {
      documentId: document.id,
      layerId: layer.id,
      sourceAssetId: layer.assetId,
      sourceRevision: asset.checksum ?? '',
      baseRevision: String(document.metadata.revision ?? 0),
    },
    draft,
  }
}

/**
 * 当前会话的草稿是否仍然指向一个存在的图层与源资产。
 *
 * 任一不成立就必须结束会话（`targetChanged`）：否则用户切文档后拖动控制点，
 * 结果会落到另一张图上。
 */
export function isWarpTargetAlive(state: WarpSessionState, document: EditorDocument): boolean {
  if (state.status !== 'editing' || !state.identity) return true
  const { identity } = state
  if (document.id !== identity.documentId) return false
  const layer = document.layers[identity.layerId]
  if (!layer || layer.type !== 'image') return false
  if (layer.assetId !== identity.sourceAssetId) return false
  const asset = document.assets[layer.assetId]
  if (!asset) return false
  return (asset.checksum ?? '') === identity.sourceRevision
}

/**
 * 定位当前选中的控制点。
 *
 * 选择按 ID 而不是下标：改网格密度会重建控制点数组，下标会失效。
 */
export function findSelectedControl(
  draft: LocalWarpDefinition | null,
  controlId: string | null | undefined,
): { readonly id: string; readonly position: LocalWarpPoint; readonly source: LocalWarpPoint } | undefined {
  if (!draft || !controlId) return undefined
  const point = draft.controlPoints.find((entry) => entry.id === controlId)
  if (!point) return undefined
  return { id: point.id, position: point.position, source: point.source }
}

/** 会话是否处于可编辑（可拖拽/可改参数）状态。 */
export function isWarpEditable(state: WarpSessionState): boolean {
  return state.status === 'editing' && state.draft !== null
}