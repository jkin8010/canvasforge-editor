/**
 * Local Warp 的 revision / 过期契约与几何指纹（WARP-01 冻结）。
 *
 * 异步 Processor（Rust/WASM）返回结果时，用户可能已经切文档、换图层、换源资产、
 * 重建选区、继续拖点或撤销。**迟到结果必须被拒绝**，不得写回文档。
 *
 * 判定顺序固定（只返回第一个不匹配原因，便于日志定位）：
 * 1. `documentId` —— 换文档；
 * 2. `layerId` —— 换图层；
 * 3. `sourceAssetId` —— 换源资产；
 * 4. `sourceRevision` —— 同一资产内容变化（导入/AI 写回/遮罩改写）；
 * 5. `selectionRevision` —— 选区重建；
 * 6. `baseRevision` —— 进入编辑时的 baseline 变化（冲突，需要用户裁决）；
 * 7. `algorithmVersion` —— 算法版本变化（旧算法结果不可复用）；
 * 8. `warpRevision` —— 网格本身变化（用户继续拖点 → 旧结果过期）。
 *
 * 判定顺序与 `checkSelectionResultFreshness` 保持一致的前四项，便于统一日志。
 *
 * 另提供 `computeLocalWarpGeometryKey`：**只由几何字段**决定的稳定指纹，
 * 明确**不包含** `previewQuality` / `renderQuality` —— 这是“质量只影响计算质量、
 * 不改变几何结果”在代码层面的可断言表达（见单测）。
 */

import type { LocalWarpDefinition, LocalWarpRevisionRef } from './types.js'

/** 过期原因。 */
export type LocalWarpStaleReason =
  | 'document-changed'
  | 'layer-changed'
  | 'source-asset-changed'
  | 'source-revision-changed'
  | 'selection-revision-changed'
  | 'base-revision-changed'
  | 'algorithm-version-changed'
  | 'warp-revision-changed'

/** 新鲜度判定结果：`current: true` 时可提交；否则 `reason` 给出首个过期原因。 */
export type LocalWarpFreshnessVerdict =
  | { readonly current: true }
  | { readonly current: false; readonly reason: LocalWarpStaleReason }

/**
 * 校验迟到结果是否仍可提交：比较请求时的完整 revision 快照与当前快照。
 *
 * 只消费纯数据，不读全局状态；`undefined` 与 `undefined` 视为相等（可选字段）。
 */
export function checkLocalWarpResultFreshness(
  requested: LocalWarpRevisionRef & { readonly baseRevision?: string; readonly algorithmVersion?: number; readonly warpRevision?: number },
  current: LocalWarpRevisionRef & { readonly baseRevision?: string; readonly algorithmVersion?: number; readonly warpRevision?: number },
): LocalWarpFreshnessVerdict {
  if (requested.documentId !== current.documentId) return { current: false, reason: 'document-changed' }
  if (requested.layerId !== current.layerId) return { current: false, reason: 'layer-changed' }
  if (requested.sourceAssetId !== current.sourceAssetId) return { current: false, reason: 'source-asset-changed' }
  if (requested.sourceRevision !== current.sourceRevision) return { current: false, reason: 'source-revision-changed' }
  if (requested.selectionRevision !== current.selectionRevision) return { current: false, reason: 'selection-revision-changed' }
  if (requested.baseRevision !== current.baseRevision) return { current: false, reason: 'base-revision-changed' }
  if (requested.algorithmVersion !== current.algorithmVersion) return { current: false, reason: 'algorithm-version-changed' }
  if (requested.warpRevision !== current.warpRevision) return { current: false, reason: 'warp-revision-changed' }
  return { current: true }
}

/** 便利判定：迟到结果是否仍然有效。 */
export function isLocalWarpResultCurrent(
  requested: LocalWarpRevisionRef & { readonly baseRevision?: string; readonly algorithmVersion?: number; readonly warpRevision?: number },
  current: LocalWarpRevisionRef & { readonly baseRevision?: string; readonly algorithmVersion?: number; readonly warpRevision?: number },
): boolean {
  return checkLocalWarpResultFreshness(requested, current).current
}

/** 从定义中提取完整 revision 快照（用于创建请求与创建结果）。 */
export function toLocalWarpRevisionRef(definition: LocalWarpDefinition): Required<LocalWarpRevisionRef> & {
  readonly baseRevision: string
  readonly algorithmVersion: number
  readonly warpRevision: number
} {
  return {
    documentId: definition.documentId,
    layerId: definition.layerId ?? '',
    sourceAssetId: definition.sourceAssetId,
    sourceRevision: definition.sourceRevision,
    selectionRevision: definition.selectionRevision ?? '',
    baseRevision: definition.baseRevision,
    algorithmVersion: definition.algorithmVersion,
    warpRevision: definition.warpRevision,
  }
}

/**
 * 计算几何指纹：**只**包含决定几何结果的字段。
 *
 * 包含：坐标空间、bounds、列/行、每个控制点的 (column,row)、源坐标、当前坐标、
 * 插值算法、边界模式与算法版本。
 *
 * **不包含**：`previewQuality`、`renderQuality`（质量只影响计算质量）、以及
 * `maskAssetId` / `selectionDefinition`（影响像素范围，但不改变网格几何）。
 * 同一个 key 对任意质量档位都必须相同。
 */
export function computeLocalWarpGeometryKey(definition: LocalWarpDefinition): string {
  const controlPoints = [...definition.controlPoints]
    .sort((left, right) => (left.row - right.row) || (left.column - right.column) || left.id.localeCompare(right.id))
    .map((point) => [
      point.id,
      point.column,
      point.row,
      formatNumber(point.source.x),
      formatNumber(point.source.y),
      formatNumber(point.position.x),
      formatNumber(point.position.y),
    ].join(','))

  return JSON.stringify({
    algorithmVersion: definition.algorithmVersion,
    space: definition.space,
    bounds: [
      formatNumber(definition.bounds.x),
      formatNumber(definition.bounds.y),
      formatNumber(definition.bounds.width),
      formatNumber(definition.bounds.height),
    ],
    columns: definition.columns,
    rows: definition.rows,
    interpolation: definition.interpolation,
    edgeMode: definition.edgeMode,
    controlPoints,
  })
}

/** 只改质量档位：返回新对象，几何指纹不变（供 UI/测试断言）。 */
export function withLocalWarpQuality(
  definition: LocalWarpDefinition,
  quality: { readonly previewQuality?: LocalWarpDefinition['previewQuality']; readonly renderQuality?: LocalWarpDefinition['renderQuality'] },
): LocalWarpDefinition {
  return {
    ...definition,
    previewQuality: quality.previewQuality ?? definition.previewQuality,
    renderQuality: quality.renderQuality ?? definition.renderQuality,
  }
}

/**
 * 控制点变化：返回 `warpRevision + 1` 的新定义（不可变更新）。
 *
 * 只要 `position` 有实际变化才递增；无变化时原样返回同一引用，避免产生空事务。
 */
export function withLocalWarpControlPosition(
  definition: LocalWarpDefinition,
  pointId: string,
  position: { readonly x: number; readonly y: number },
): LocalWarpDefinition {
  const index = definition.controlPoints.findIndex((point) => point.id === pointId)
  if (index < 0) return definition
  const target = definition.controlPoints[index]!
  if (target.position.x === position.x && target.position.y === position.y) return definition
  const controlPoints = definition.controlPoints.map((point, currentIndex) => (
    currentIndex === index ? { ...point, position: { x: position.x, y: position.y } } : point
  ))
  return { ...definition, controlPoints, warpRevision: definition.warpRevision + 1 }
}

/** 数值格式化：去掉 `-0`，保持指纹稳定。 */
function formatNumber(value: number): number {
  return Object.is(value, -0) ? 0 : value
}