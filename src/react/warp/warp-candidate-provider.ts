/**
 * Warp 候选 Provider 契约与确定性 Mock（WARP-04）。
 *
 * 真实 provider 需要网络与凭据；Mock 让整条"请求 → 候选 → 对比 → 接受/拒绝"的交互
 * 可以离线、可重复地验收。**Mock 不能作为图像质量证据**——它只产出确定性的几何位移。
 */

import type { LocalWarpDefinition, LocalWarpPoint } from '../../core/index.js'
import type {
  WarpCandidateBinding,
  WarpCandidateProvenance,
  WarpGridCandidate,
} from './warp-candidate.js'

/** 候选请求：**脱离 viewport**，只含几何与溯源所需信息。 */
export interface WarpCandidateRequest {
  readonly binding: WarpCandidateBinding
  readonly baseWarpRevision: number
  /** 源图尺寸（模型需要知道像素尺度）。 */
  readonly sourceSize: { readonly width: number; readonly height: number }
  /** 当前网格（源资产像素坐标），供模型作为起点。 */
  readonly grid: {
    readonly columns: number
    readonly rows: number
    readonly controlPoints: readonly { readonly id: string; readonly position: LocalWarpPoint }[]
  }
  /** 用户的变形意图（自然语言）；可为空。 */
  readonly intent?: string
  readonly capabilityVersion: number
}

/** Provider 契约。 */
export interface WarpCandidateProvider {
  readonly id: string
  readonly kind: 'mock' | 'real'
  readonly model?: string
  propose(request: WarpCandidateRequest): Promise<WarpGridCandidate>
}

/** Mock provider 的确定性参数。 */
export interface MockWarpProviderOptions {
  readonly id?: string
  /** 网格位移幅度（源像素），默认 6。 */
  readonly displacement?: number
  /** 置信度，默认 0.9。 */
  readonly confidence?: number
  /** 固定延迟（毫秒），用于验证取消/过期；默认 0。 */
  readonly delayMs?: number
  /** 固定过期时间（ISO），用于验证过期分支。 */
  readonly expiresAt?: string
}

/**
 * 确定性 Mock Provider。
 *
 * 算法：把**除四角外的内部控制点**沿"朝中心"方向平移固定幅度。
 * - 四角保持不动 ⇒ 结果始终是合法网格（不会自交），也不会超出源图；
 * - 位移固定 ⇒ 同一输入永远得到同一输出，便于断言与回归。
 *
 * 明确不做的：不模拟真实模型的语义理解。它只验证管线，不验证质量。
 */
export function createMockWarpCandidateProvider(options: MockWarpProviderOptions = {}): WarpCandidateProvider {
  const displacement = options.displacement ?? 6
  const confidence = options.confidence ?? 0.9
  const delayMs = options.delayMs ?? 0
  const id = options.id ?? 'mock-warp-candidate'

  return {
    id,
    kind: 'mock',
    async propose(request: WarpCandidateRequest): Promise<WarpGridCandidate> {
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs))

      const { columns, rows } = request.grid
      const centreX = request.sourceSize.width / 2
      const centreY = request.sourceSize.height / 2
      const isCorner = (index: number): boolean => {
        const column = index % columns
        const row = Math.floor(index / columns)
        return (column === 0 || column === columns - 1) && (row === 0 || row === rows - 1)
      }

      const controlPoints = request.grid.controlPoints.map((point, index) => {
        if (isCorner(index)) return { id: point.id, position: { ...point.position } }
        const dx = centreX - point.position.x
        const dy = centreY - point.position.y
        const length = Math.hypot(dx, dy)
        // 正好在中心时无方向可推，保持原位（避免 NaN）。
        if (length < 1e-6) return { id: point.id, position: { ...point.position } }
        return {
          id: point.id,
          position: {
            x: point.position.x + (dx / length) * displacement,
            y: point.position.y + (dy / length) * displacement,
          },
        }
      })

      const provenance: WarpCandidateProvenance = {
        providerId: id,
        runId: `mock-run-${request.binding.documentId}-${request.baseWarpRevision}`,
        capabilityVersion: request.capabilityVersion,
        ...(options.expiresAt ? { expiresAt: options.expiresAt } : {}),
      }

      return {
        kind: 'candidateWarp',
        candidateId: `mock-candidate-${request.binding.documentId}-${request.baseWarpRevision}`,
        binding: request.binding,
        provenance,
        baseWarpRevision: request.baseWarpRevision,
        controlPoints,
        confidence,
        status: 'preview',
      }
    },
  }
}

/** 由草稿构造请求（脱离 viewport：只用文档与网格数据）。 */
export function createWarpCandidateRequest(input: {
  readonly definition: LocalWarpDefinition
  readonly documentId: string
  readonly baseRevision: string
  readonly capabilityVersion: number
  readonly intent?: string
}): WarpCandidateRequest {
  const { definition } = input
  return {
    binding: {
      documentId: input.documentId,
      baseRevision: input.baseRevision,
      layerId: definition.layerId ?? '',
      sourceAssetId: definition.sourceAssetId,
      sourceRevision: definition.sourceRevision,
    },
    baseWarpRevision: definition.warpRevision,
    sourceSize: { width: definition.bounds.width, height: definition.bounds.height },
    grid: {
      columns: definition.columns,
      rows: definition.rows,
      controlPoints: definition.controlPoints.map((point) => ({
        id: point.id,
        position: { ...point.position },
      })),
    },
    ...(input.intent ? { intent: input.intent } : {}),
    capabilityVersion: input.capabilityVersion,
  }
}
