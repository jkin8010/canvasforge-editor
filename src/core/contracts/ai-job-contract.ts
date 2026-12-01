import type { MaskMode, PixelDescription } from './pixel-contract.js'
import type { HistoryScopeManager } from './history-scope.js'

export type AiJobState = 'queued' | 'running' | 'preview-ready' | 'accepted' | 'rejected' | 'failed' | 'cancelled' | 'stale'

export interface AiJobInputRevision {
  assetId: string
  revision: string
  maskAssetId?: string
  maskRevision?: string
}

export interface AiJobScope {
  scopeId: string
  sessionRevision: number
}

export interface AiJobRequest {
  jobId: string
  documentId: string
  capabilityId: string
  providerId: string
  input: AiJobInputRevision
  scope: AiJobScope
  targetLayerId?: string
  schemaVersion: number
  parameters: Readonly<Record<string, unknown>>
}

export interface AiResultAsset {
  id: string
  kind: 'mask' | 'image' | 'depth' | 'normal'
  revision: string
  description: PixelDescription
  maskMode?: MaskMode
}

export interface AiJobResult {
  jobId: string
  documentId: string
  state: 'preview-ready' | 'accepted'
  input: AiJobInputRevision
  scope: AiJobScope
  assets: readonly AiResultAsset[]
  provenance: { pluginId: string; providerId: string; model?: string; algorithmVersion?: string }
}

export function isAiResultCurrent(
  request: AiJobRequest,
  current: { documentId: string; scopeId: string; sessionRevision: number; input: AiJobInputRevision },
): boolean {
  return request.documentId === current.documentId
    && request.scope.scopeId === current.scopeId
    && request.scope.sessionRevision === current.sessionRevision
    && request.input.assetId === current.input.assetId
    && request.input.revision === current.input.revision
    && request.input.maskAssetId === current.input.maskAssetId
    && request.input.maskRevision === current.input.maskRevision
}

/** Validates a job against the live scope registry, including scope closure. */
export function isAiJobCurrentInScope(
  request: AiJobRequest,
  current: { documentId: string; input: AiJobInputRevision },
  scopes: Pick<HistoryScopeManager, 'isCurrent'>,
): boolean {
  if (!scopes.isCurrent(request.scope.scopeId, request.scope.sessionRevision, request.documentId)) return false
  return isAiResultCurrent(request, {
    ...current,
    scopeId: request.scope.scopeId,
    sessionRevision: request.scope.sessionRevision,
  })
}
