/**
 * Warp AI 候选契约（WARP-04）。
 *
 * ## 与本地网格变形的关系
 *
 * 本地拖控制点（WARP-02）不需要任何模型；这里定义的是**可选**能力：
 * 把"源图版本 + 选择范围 + 网格拓扑 + 变形意图"交给 image-edit / Design Agent，
 * 拿回一个候选让用户**对比**。
 *
 * ## 两类候选（第一版）
 *
 * - `candidateWarp`：模型给出网格控制点（甚至 Mask），仍由**本地 Processor** 渲染，
 *   因此像素质量与本地变形完全一致；
 * - `candidateAsset`：模型直接给一张完整图像，用于对比"模型理解的结果"。
 *   注意这**不是**网格变形的等价物：模型可能补全新内容，必须如实标识。
 *
 * ## 为什么分离 `candidateWarp` 与 `candidateAsset`
 *
 * 把模型生成的"补全新内容"伪装成纯网格变形，会让用户以为这是可继续编辑的网格结果。
 * 两者语义不同，UI 必须分开呈现，接受路径也不同。
 *
 * ## 安全边界
 *
 * 候选必须绑定 `documentId` / `baseRevision` / 源资源 revision / provider-run 溯源，
 * 接受前重新校验。未知模型字段进 `pluginNamespace`，不进 Core 固定字段。
 */

import type { LocalWarpDefinition, LocalWarpPoint } from '../../core/index.js'

/** 候选来源：本地还是模型。 */
export type WarpCandidateOrigin = 'local-grid' | 'model'

/** 候选状态。 */
export type WarpCandidateStatus = 'preview' | 'accepted' | 'rejected' | 'expired'

/** 溯源信息（用于 UI 标注与审计，不参与几何）。 */
export interface WarpCandidateProvenance {
  readonly providerId: string
  readonly model?: string
  /** Agent run（与 Editor Bridge 的 agentRunId 对齐）。 */
  readonly runId: string
  /** 能力/算法版本。 */
  readonly capabilityVersion: number
  /** 超过此时间候选不再可用（ISO 8601）。 */
  readonly expiresAt?: string
}

/** 候选绑定：接受前必须全部重新校验。 */
export interface WarpCandidateBinding {
  readonly documentId: string
  readonly baseRevision: string
  readonly layerId: string
  readonly sourceAssetId: string
  readonly sourceRevision: string
}

/** 模型给出的网格候选。 */
export interface WarpGridCandidate {
  readonly kind: 'candidateWarp'
  readonly candidateId: string
  readonly binding: WarpCandidateBinding
  readonly provenance: WarpCandidateProvenance
  /** 基于的本地草稿修订号（用于拒绝过期候选）。 */
  readonly baseWarpRevision: number
  /** 候选控制点位置（与本地定义同序、同 ID）。 */
  readonly controlPoints: readonly { readonly id: string; readonly position: LocalWarpPoint }[]
  /** 模型自报置信度 0–1；低置信度 UI 必须提示，不能静默当成功。 */
  readonly confidence: number
  /** 未知模型字段放这里，不进 Core 固定字段。 */
  readonly pluginNamespace?: Readonly<Record<string, unknown>>
  readonly status: WarpCandidateStatus
}

/** 模型给出的图像候选。 */
export interface WarpAssetCandidate {
  readonly kind: 'candidateAsset'
  readonly candidateId: string
  readonly binding: WarpCandidateBinding
  readonly provenance: WarpCandidateProvenance
  readonly baseWarpRevision: number
  /** 候选图像资产引用（像素留在宿主，不经过 MCP）。 */
  readonly asset: {
    readonly assetId: string
    readonly revision: string
    readonly width: number
    readonly height: number
    readonly mimeType: string
  }
  /** 模型是否可能引入了网格变形之外的新内容（补全/重绘）。 */
  readonly mayContainGeneratedContent: boolean
  readonly confidence: number
  readonly pluginNamespace?: Readonly<Record<string, unknown>>
  readonly status: WarpCandidateStatus
}

export type WarpCandidate = WarpGridCandidate | WarpAssetCandidate

/** 候选校验错误码。 */
export type WarpCandidateErrorCode =
  | 'wrong-document'
  | 'stale-revision'
  | 'stale-warp-revision'
  | 'expired'
  | 'unknown-control-point'
  | 'invalid-confidence'

export interface WarpCandidateValidation {
  readonly ok: boolean
  readonly code?: WarpCandidateErrorCode
  readonly message?: string
}

/** 低置信度阈值：低于此值 UI 必须显式提示。 */
export const WARP_CANDIDATE_LOW_CONFIDENCE = 0.6

/**
 * 校验候选是否仍可用于当前草稿。
 *
 * 顺序刻意与 `checkLocalWarpResultFreshness` 一致：**先判身份，再判修订，最后判时间**。
 * 这样错误码能准确指向"哪里变了"，而不是一律报过期。
 */
export function validateWarpCandidate(input: {
  readonly candidate: WarpCandidate
  readonly currentDocumentId: string
  readonly currentRevision: string
  readonly currentLayerId: string
  readonly currentSourceAssetId: string
  readonly currentSourceRevision: string
  readonly currentWarpRevision: number
  readonly now?: Date
}): WarpCandidateValidation {
  const { candidate } = input
  const binding = candidate.binding

  if (binding.documentId !== input.currentDocumentId) {
    return { ok: false, code: 'wrong-document', message: 'Candidate belongs to a different document.' }
  }
  if (binding.layerId !== input.currentLayerId
    || binding.sourceAssetId !== input.currentSourceAssetId
    || binding.sourceRevision !== input.currentSourceRevision) {
    return { ok: false, code: 'stale-revision', message: 'Candidate target or source asset changed.' }
  }
  if (binding.baseRevision !== input.currentRevision) {
    return { ok: false, code: 'stale-revision', message: 'Document revision changed since the candidate was requested.' }
  }
  if (candidate.baseWarpRevision !== input.currentWarpRevision) {
    return { ok: false, code: 'stale-warp-revision', message: 'The warp grid changed since the candidate was requested.' }
  }
  if (!Number.isFinite(candidate.confidence) || candidate.confidence < 0 || candidate.confidence > 1) {
    return { ok: false, code: 'invalid-confidence', message: 'Confidence must be within 0..1.' }
  }
  if (candidate.provenance.expiresAt) {
    const expires = Date.parse(candidate.provenance.expiresAt)
    if (Number.isFinite(expires)) {
      const now = (input.now ?? new Date()).getTime()
      if (now > expires) return { ok: false, code: 'expired', message: 'Candidate has expired.' }
    }
  }
  return { ok: true }
}

/**
 * 把网格候选应用到本地定义（生成新定义，不修改入参）。
 *
 * 只替换控制点位置；拓扑、行列数、bounds 等保持本地定义不变——
 * 模型无权改变网格结构（那会使用户已做的拖拽失去意义）。
 */
export function applyGridCandidate(
  definition: LocalWarpDefinition,
  candidate: WarpGridCandidate,
): { ok: true; definition: LocalWarpDefinition } | { ok: false; code: WarpCandidateErrorCode; message: string } {
  const byId = new Map(candidate.controlPoints.map((point) => [point.id, point.position]))
  // 候选必须覆盖**全部**本地控制点：缺控制点会静默留下旧位置，造成"部分变形"的错觉。
  for (const point of definition.controlPoints) {
    if (!byId.has(point.id)) {
      return { ok: false, code: 'unknown-control-point', message: `Candidate is missing control point ${point.id}.` }
    }
  }
  return {
    ok: true,
    definition: {
      ...definition,
      controlPoints: definition.controlPoints.map((point) => ({
        ...point,
        position: { ...byId.get(point.id)! },
      })),
      warpRevision: definition.warpRevision + 1,
    },
  }
}

/** 候选是否低置信度（UI 必须提示）。 */
export function isLowConfidence(candidate: WarpCandidate): boolean {
  return candidate.confidence < WARP_CANDIDATE_LOW_CONFIDENCE
}