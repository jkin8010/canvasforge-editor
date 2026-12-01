import type { ProcessorSource } from '../../processor/index.js'

/**
 * E3-AI-01：可插拔 AI 抠图 Provider 契约。
 *
 * Core 只依赖本接口；Playground/宿主可注册任意模型实现（Mock 或真实网络），
 * 替换 Provider 不需要修改 Mask Editor / Job service。
 */
export interface AiCutoutRevisionedSource extends ProcessorSource {
  /** 资源/会话修订：accept 前必须仍与当前文档/蒙版一致。 */
  readonly revision: string
}

export interface AiCutoutScope {
  readonly kind: 'document' | 'mask'
  readonly layerId?: string
  /** Mask Editor 子会话修订；任何子文档变更都会推进它。 */
  readonly sessionRevision: number
}

export interface AiCutoutRequest {
  readonly documentId: string
  /** 当前 Mask Editor 渲染出的蒙版（或文档级选区）覆盖度 PNG。 */
  readonly source: AiCutoutRevisionedSource
  readonly mask?: AiCutoutRevisionedSource
  readonly scope: AiCutoutScope
  readonly model?: string
}

export interface AiCutoutCandidate {
  /** 候选覆盖度 PNG（不透明灰度或 alpha 语义均可，由既有 mask 语义消费）。 */
  readonly mask: ProcessorSource
  readonly confidence?: number
  readonly source: {
    readonly providerId: string
    readonly model?: string
    readonly revision: string
  }
  readonly metadata?: Readonly<Record<string, unknown>>
}

export interface AiCutoutProgress {
  readonly progress: number
  readonly message?: string
}

export interface AiCutoutProvider {
  readonly id: string
  readonly label: string
  /**
   * `mock` = 确定性假数据（实验室/离线）；`real` = 真实模型（网络）。
   * UI 必须据此**如实标注**，不得把 mock 当成已完成模型。
   */
  readonly kind?: 'mock' | 'real'
  /** 该 Provider 使用的模型名（写入 request.model；不写死任何 mock 值）。 */
  readonly model?: string
  supports(request: AiCutoutRequest): boolean
  run(
    request: AiCutoutRequest,
    signal: AbortSignal,
    onProgress: (progress: AiCutoutProgress) => void,
  ): Promise<AiCutoutCandidate>
}

export type AiJobStatus =
  | 'idle'
  | 'running'
  | 'preview'
  | 'accepted'
  | 'rejected'
  | 'cancelled'
  | 'failed'
  | 'expired'
  | 'unavailable'

export interface AiJobError {
  readonly code: string
  readonly message: string
}

export interface AiJobState {
  readonly status: AiJobStatus
  readonly progress: number
  readonly attempt: number
  readonly providerId?: string
  readonly candidate?: AiCutoutCandidate
  readonly error?: AiJobError
  /** 当前请求 token（测试与调试用；UI 不依赖它做业务判断）。 */
  readonly token: number
}
