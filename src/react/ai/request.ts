import type { ProcessorSource } from '../../processor/index.js'
import type { AiCutoutRequest, AiCutoutRevisionedSource } from './provider.js'

/**
 * MATTING-AI-01：AI 抠图请求构造与"是否仍然有效"判定的**纯函数**。
 *
 * 从 `AiCutoutBar` 中抽出，保证两件事可单测、不依赖 React：
 *  1. **source 与 mask 分离**：`source` 是图层原图（真实模型要抠的像素），`mask` 是当前
 *     Mask Editor 蒙版（只作为提示/上下文）。旧实现把同一个蒙版画布塞进两者，且写死
 *     `model: 'mock'` —— mock 结果因此"看起来像真的"，也拿不到图层原图。
 *  2. **stale 判定统一**：documentId / layerId / mask revision / scope session revision /
 *     source 资产身份，任何一项变化都让在途结果失效（accept 前复核）。
 */

export interface AiCutoutLayerSource {
  readonly source: ProcessorSource
  /** 图层原图资产 id（宿主提供；用于把 source 修订绑到具体资产）。 */
  readonly assetId?: string
}

export interface BuildAiCutoutRequestInput {
  readonly documentId: string
  readonly layerId: string
  /** 当前 mask 的 revision（assetId 或 revision.id，由宿主给出）。 */
  readonly maskRevision: string
  /** Mask Editor 子会话修订：任何子文档变更都会推进它。 */
  readonly scopeSessionRevision: number
  /** 图层原图（不是 mask 画布）。 */
  readonly source: ProcessorSource
  /** 图层原图资产 id（可缺省；缺省时 source 修订只绑会话）。 */
  readonly sourceAssetId?: string
  /** 当前蒙版（可缺省：仅当宿主能导出时才带上）。 */
  readonly mask?: ProcessorSource
  /** Provider 声明的模型名（不再硬编码 mock）。 */
  readonly model?: string
}

/** source 修订 = 资产身份 + 子会话修订；两者任一变化都必须重新抠图。 */
export function aiCutoutSourceRevision(sourceAssetId: string | undefined, scopeSessionRevision: number): string {
  return `${sourceAssetId ?? 'layer'}:${scopeSessionRevision}`
}

function revisioned(source: ProcessorSource, revision: string): AiCutoutRevisionedSource {
  return { ...source, revision }
}

export function buildAiCutoutRequest(input: BuildAiCutoutRequestInput): AiCutoutRequest {
  return {
    documentId: input.documentId,
    source: revisioned(input.source, aiCutoutSourceRevision(input.sourceAssetId, input.scopeSessionRevision)),
    ...(input.mask ? { mask: revisioned(input.mask, input.maskRevision) } : {}),
    scope: { kind: 'mask', layerId: input.layerId, sessionRevision: input.scopeSessionRevision },
    ...(input.model ? { model: input.model } : {}),
  }
}

export interface AiCutoutCurrentTarget {
  readonly documentId: string
  readonly layerId: string
  readonly maskRevision: string
  readonly scopeSessionRevision: number
  readonly sourceAssetId?: string
}

/** accept/交付前复核：请求的目标与修订是否仍与当前一致。 */
export function isAiCutoutRequestCurrent(request: AiCutoutRequest, target: AiCutoutCurrentTarget): boolean {
  if (request.scope.kind !== 'mask') return false
  if (request.documentId !== target.documentId) return false
  if (request.scope.layerId !== target.layerId) return false
  if (request.scope.sessionRevision !== target.scopeSessionRevision) return false
  if (request.source.revision !== aiCutoutSourceRevision(target.sourceAssetId, target.scopeSessionRevision)) return false
  return request.mask?.revision === target.maskRevision
}
