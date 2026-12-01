/**
 * Versioned boundary between a trusted Editor Host and an Agent Bridge.
 * This contract deliberately contains asset references and revisions only;
 * browser Blobs, credentials and document mutation APIs stay inside the Host.
 */
export const EDITOR_AGENT_BRIDGE_VERSION = 'v1' as const

export type EditorAgentOperation =
  | 'editor.get_context'
  | 'editor.propose_cutout'
  | 'editor.propose_mask_refine'
  | 'editor.preview_patch'
  | 'editor.reject_patch'
  | 'editor.get_job'

export type EditorAgentScope =
  | { readonly kind: 'document' }
  | { readonly kind: 'mask'; readonly layerId: string; readonly sessionRevision: number }

/** Public, non-identifying session handle that may be handed to a Host channel. */
export interface EditorAgentSessionTicket {
  readonly sessionId: string
  readonly documentId: string
  readonly documentRevision: number
  readonly scope: EditorAgentScope
  readonly expiresAt: string
}
export interface EditorAgentRequest {
  readonly protocolVersion: typeof EDITOR_AGENT_BRIDGE_VERSION
  readonly requestId: string
  readonly sessionId: string
  readonly documentId: string
  readonly documentRevision: number
  readonly scope: EditorAgentScope
  readonly operation: EditorAgentOperation
  readonly inputs: Readonly<Record<string, unknown>>
}

export interface EditorAgentAssetRef {
  readonly assetId: string
  readonly revision: string
  readonly mimeType: 'image/png' | 'image/webp' | 'image/jpeg'
  readonly width: number
  readonly height: number
}

export interface EditorAgentProposal {
  readonly proposalId: string
  readonly documentId: string
  readonly baseRevision: number
  readonly scope: EditorAgentScope
  readonly status: 'preview' | 'stale' | 'accepted' | 'rejected' | 'expired'
  readonly previewAsset?: EditorAgentAssetRef
  readonly provenance: {
    readonly agentRunId: string
    readonly skillId: string
    readonly providerId?: string
    readonly model?: string
  }
  /** The Host UI, never a Skill/MCP argument, owns this decision. */
  readonly requiresUserAcceptance: true
}

export type EditorAgentErrorCode =
  | 'UNAUTHENTICATED'
  | 'SESSION_EXPIRED'
  | 'WRONG_DOCUMENT'
  | 'STALE_REVISION'
  | 'SCOPE_DENIED'
  | 'UNSUPPORTED_OPERATION'
  | 'INVALID_ARGUMENT'
  | 'EDITOR_UNAVAILABLE'

export type EditorAgentResponse<T = unknown> =
  | { readonly protocolVersion: typeof EDITOR_AGENT_BRIDGE_VERSION; readonly requestId: string; readonly ok: true; readonly result: T }
  | { readonly protocolVersion: typeof EDITOR_AGENT_BRIDGE_VERSION; readonly requestId: string; readonly ok: false; readonly error: { readonly code: EditorAgentErrorCode; readonly retryable: boolean } }

const ALLOWED_OPERATIONS = new Set<EditorAgentOperation>([
  'editor.get_context',
  'editor.propose_cutout',
  'editor.propose_mask_refine',
  'editor.preview_patch',
  'editor.reject_patch',
  'editor.get_job',
])

function isBoundedJsonValue(value: unknown, depth = 0, seen = new Set<object>()): boolean {
  if (depth > 16) return false
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'object') return false
  if (seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) return value.length <= 1_000 && value.every((item) => isBoundedJsonValue(item, depth + 1, seen))
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return false
  return Object.entries(value).every(([key, item]) =>
    key !== '__proto__' && key !== 'constructor' && key !== 'prototype'
      && isBoundedJsonValue(item, depth + 1, seen),
  )
}

/** Validate the public request shape before dispatching it into an Editor Host. */
export function validateEditorAgentRequest(value: unknown): value is EditorAgentRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const request = value as Partial<EditorAgentRequest>
  const allowedRequestKeys = new Set(['protocolVersion', 'requestId', 'sessionId', 'documentId', 'documentRevision', 'scope', 'operation', 'inputs'])
  if (Object.keys(request).some((key) => !allowedRequestKeys.has(key))) return false
  if (request.protocolVersion !== EDITOR_AGENT_BRIDGE_VERSION) return false
  const hasControlCharacters = (input: string) => /[\u0000-\u001f\u007f]/.test(input)
  if (typeof request.requestId !== 'string' || request.requestId.length < 1 || request.requestId.length > 128 || hasControlCharacters(request.requestId)) return false
  if (typeof request.sessionId !== 'string' || request.sessionId.length < 1 || request.sessionId.length > 128 || hasControlCharacters(request.sessionId)) return false
  if (typeof request.documentId !== 'string' || request.documentId.length < 1 || request.documentId.length > 256 || hasControlCharacters(request.documentId)) return false
  if (!Number.isSafeInteger(request.documentRevision) || (request.documentRevision ?? -1) < 0) return false
  if (typeof request.operation !== 'string' || !ALLOWED_OPERATIONS.has(request.operation as EditorAgentOperation)) return false
  if (!request.scope || typeof request.scope !== 'object') return false
  if (request.scope.kind === 'mask') {
    if (Object.keys(request.scope).some((key) => !['kind', 'layerId', 'sessionRevision'].includes(key))) return false
    if (typeof request.scope.layerId !== 'string' || request.scope.layerId.length < 1 || request.scope.layerId.length > 256 || hasControlCharacters(request.scope.layerId)) return false
    if (!Number.isSafeInteger(request.scope.sessionRevision) || request.scope.sessionRevision < 0) return false
  } else if (request.scope.kind !== 'document' || Object.keys(request.scope).some((key) => key !== 'kind')) return false
  if (!request.inputs || typeof request.inputs !== 'object' || Array.isArray(request.inputs)) return false
  if (!isBoundedJsonValue(request.inputs)) return false
  try {
    return new TextEncoder().encode(JSON.stringify(request.inputs)).byteLength <= 65_536
  } catch {
    return false
  }
}
