/**
 * Selection 迟到结果契约（CUT-01A 冻结）。
 *
 * 选区计算是**异步**的（UI 画一笔 → 处理器/标记预览跑一段时间 → 结果回来）。期间用户可能：
 * 换文档、换图层、换源资产、或源资产 revision 变化（导入/AI 写回/遮罩改写）。
 * 迟到的结果**必须被拒绝提交**，否则会把像素写到错误的文档/图层上。
 *
 * 本模块只提供**纯函数判定**：调用方（UI/处理器边界）在拿到结果、以及提交前各判一次；
 * 传入「请求时的目标快照」与「当前目标快照」，比较全部身份字段。
 *
 * 判定顺序固定（返回值只给第一个不匹配原因，便于日志定位）：
 * 1. `requestId` —— 结果必须对应当前请求（旧请求的迟到结果直接丢弃，即使目标没变）；
 * 2. `documentId` —— 换文档；
 * 3. `layerId` —— 换图层；
 * 4. `sourceAssetId` —— 换了源资产（例如重新导入）；
 * 5. `sourceRevision` —— 同一资产的 revision 变化（AI/导入/遮罩改写等）。
 */
export interface SelectionComputeTarget {
  /** 每次发起计算都会生成的新 id；结果必须原样带回。 */
  readonly requestId: string
  readonly documentId: string
  readonly layerId: string
  readonly sourceAssetId: string
  /** 源资产的内容 revision（`DocumentAsset.checksum` 或遮罩 revision 的 sourceRevision）。 */
  readonly sourceRevision: string
}

export type SelectionStaleReason =
  | 'request-superseded'
  | 'document-changed'
  | 'layer-changed'
  | 'source-asset-changed'
  | 'source-revision-changed'

export interface SelectionFreshnessVerdict {
  readonly accepted: boolean
  /** 被拒绝时的首个不匹配原因；accepted 时省略。 */
  readonly reason?: SelectionStaleReason
}

/** 检查迟到结果是否仍属于当前目标；只消费纯数据，不读全局状态。 */
export function checkSelectionResultFreshness(
  result: SelectionComputeTarget,
  current: SelectionComputeTarget,
): SelectionFreshnessVerdict {
  if (result.requestId !== current.requestId) return { accepted: false, reason: 'request-superseded' }
  if (result.documentId !== current.documentId) return { accepted: false, reason: 'document-changed' }
  if (result.layerId !== current.layerId) return { accepted: false, reason: 'layer-changed' }
  if (result.sourceAssetId !== current.sourceAssetId) return { accepted: false, reason: 'source-asset-changed' }
  if (result.sourceRevision !== current.sourceRevision) return { accepted: false, reason: 'source-revision-changed' }
  return { accepted: true }
}

/** 便利判定：迟到结果是否可以提交。 */
export function isSelectionResultCurrent(
  result: SelectionComputeTarget,
  current: SelectionComputeTarget,
): boolean {
  return checkSelectionResultFreshness(result, current).accepted
}
