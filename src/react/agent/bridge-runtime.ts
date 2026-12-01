import { intersectWithHostClaims } from './capability-registry.js'
import {
  EDITOR_AGENT_BRIDGE_VERSION,
  validateEditorAgentRequest,
  type EditorAgentAssetRef,
  type EditorAgentOperation,
  type EditorAgentProposal,
  type EditorAgentRequest,
  type EditorAgentResponse,
  type EditorAgentScope,
  type EditorAgentSessionTicket,
} from './bridge-contract.js'

const MAX_SESSION_TTL_MS = 15 * 60 * 1000
const DEFAULT_SESSION_TTL_MS = 5 * 60 * 1000
const MAX_SESSION_REQUESTS = 256
const MAX_IN_FLIGHT_REQUESTS = 4
const MAX_ACTIVE_SESSIONS = 128
const MAX_RESULT_BYTES = 65_536

export interface EditorAgentHostSnapshot {
  readonly documentId: string
  readonly documentRevision: number
  readonly scope: EditorAgentScope
}

export interface EditorAgentHost {
  getSnapshot(): EditorAgentHostSnapshot
  getContext(scope: EditorAgentScope, signal: AbortSignal): Promise<Readonly<Record<string, unknown>>>
  proposeCutout(inputs: Readonly<Record<string, unknown>>, signal: AbortSignal): Promise<Omit<EditorAgentProposal, 'provenance' | 'requiresUserAcceptance'>>
  proposeMaskRefine(inputs: Readonly<Record<string, unknown>>, signal: AbortSignal): Promise<Omit<EditorAgentProposal, 'provenance' | 'requiresUserAcceptance'>>
  previewPatch(inputs: Readonly<Record<string, unknown>>, signal: AbortSignal): Promise<Readonly<Record<string, unknown>>>
  rejectPatch(inputs: Readonly<Record<string, unknown>>, signal: AbortSignal): Promise<Readonly<Record<string, unknown>>>
  getJob(inputs: Readonly<Record<string, unknown>>, signal: AbortSignal): Promise<Readonly<Record<string, unknown>>>
  discardResult?(result: unknown): void
}

export interface EditorAgentTrustedCall {
  /** Supplied by the authenticated gateway, never copied from MCP tool arguments. */
  readonly ownerId: string
  readonly agentRunId: string
  readonly skillId: string
}

interface ActiveSession {
  readonly descriptor: ActiveEditorAgentSession
  readonly host: EditorAgentHost
  readonly inFlight: Map<string, AbortController>
  readonly seenRequestIds: Set<string>
}

interface ActiveEditorAgentSession extends EditorAgentSessionTicket {
  readonly ownerId: string
  readonly agentRunId: string
}

function sameScope(left: EditorAgentScope, right: EditorAgentScope): boolean {
  if (left.kind !== right.kind) return false
  if (left.kind === 'document' || right.kind === 'document') return left.kind === right.kind
  return left.layerId === right.layerId && left.sessionRevision === right.sessionRevision
}

function hasControlCharacters(value: string): boolean {
  return /[\u0000-\u001f\u007f]/.test(value)
}

function sanitizeScope(value: unknown): EditorAgentScope | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const scope = value as Partial<EditorAgentScope>
  if (!Object.hasOwn(scope, 'kind')) return undefined
  if (scope.kind === 'document') {
    return Object.keys(scope).length === 1
      ? { kind: 'document' }
      : undefined
  }
  if (scope.kind !== 'mask') return undefined
  if (
    Object.keys(scope).some((key) => !['kind', 'layerId', 'sessionRevision'].includes(key))
    || typeof scope.layerId !== 'string' || scope.layerId.length < 1 || scope.layerId.length > 256
    || hasControlCharacters(scope.layerId)
    || !Number.isSafeInteger(scope.sessionRevision)
    || (scope.sessionRevision ?? -1) < 0
  ) return undefined
  return {
    kind: 'mask',
    layerId: scope.layerId,
    sessionRevision: scope.sessionRevision!,
  }
}

function isProposalForRequest(
  value: unknown,
  request: EditorAgentRequest,
): value is Omit<EditorAgentProposal, 'provenance' | 'requiresUserAcceptance'> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proposal = value as Partial<EditorAgentProposal>
  const scope = sanitizeScope(proposal.scope)
  return typeof proposal.proposalId === 'string'
    && proposal.proposalId.length > 0
    && proposal.proposalId.length <= 128
    && !hasControlCharacters(proposal.proposalId)
    && proposal.documentId === request.documentId
    && proposal.baseRevision === request.documentRevision
    && proposal.status === 'preview'
    && Boolean(scope && sameScope(scope, request.scope))
}

function sanitizeAssetRef(value: unknown): EditorAgentAssetRef | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const asset = value as Partial<EditorAgentAssetRef>
  if (
    typeof asset.assetId !== 'string' || !asset.assetId || asset.assetId.length > 256
    || hasControlCharacters(asset.assetId)
    || typeof asset.revision !== 'string' || !asset.revision || asset.revision.length > 128
    || hasControlCharacters(asset.revision)
    || !['image/png', 'image/webp', 'image/jpeg'].includes(asset.mimeType ?? '')
    || !Number.isSafeInteger(asset.width) || (asset.width ?? 0) < 1 || (asset.width ?? 0) > 32_768
    || !Number.isSafeInteger(asset.height) || (asset.height ?? 0) < 1 || (asset.height ?? 0) > 32_768
  ) return undefined
  return {
    assetId: asset.assetId,
    revision: asset.revision,
    mimeType: asset.mimeType as EditorAgentAssetRef['mimeType'],
    width: asset.width!,
    height: asset.height!,
  }
}

function cloneBoundedJson(value: unknown, depth = 0, seen = new Set<object>()): unknown {
  if (depth > 16) throw new TypeError('Host result exceeds maximum nesting')
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (!value || typeof value !== 'object' || seen.has(value)) throw new TypeError('Host result must contain JSON values only')
  seen.add(value)
  if (Array.isArray(value)) {
    if (value.length > 1_000) throw new TypeError('Host result array is too large')
    return value.map((item) => cloneBoundedJson(item, depth + 1, seen))
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError('Host result object is not plain JSON')
  const clone: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') throw new TypeError('Host result contains a forbidden key')
    clone[key] = cloneBoundedJson(item, depth + 1, seen)
  }
  return clone
}

function sanitizeHostResult(value: unknown): unknown {
  const clone = cloneBoundedJson(value)
  if (new TextEncoder().encode(JSON.stringify(clone)).byteLength > MAX_RESULT_BYTES) {
    throw new TypeError('Host result exceeds the protocol size limit')
  }
  return clone
}

function discardHostResult(host: EditorAgentHost, result: unknown): void {
  try {
    host.discardResult?.(result)
  } catch {
    // Cleanup failure must not mask the protocol error that caused disposal.
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null))
}

function projectHostResult(operation: EditorAgentOperation, value: unknown): unknown {
  if (!isPlainRecord(value)) throw new TypeError('Host result must be an object')
  switch (operation) {
    case 'editor.get_context': {
      if (typeof value.documentId !== 'string' || !Number.isSafeInteger(value.documentRevision)) throw new TypeError('Invalid context identity')
      const scope = sanitizeScope(value.scope)
      if (!scope || !Array.isArray(value.operationIds) || value.operationIds.length > 64
        || !value.operationIds.every((id) => typeof id === 'string' && id.length <= 128 && !hasControlCharacters(id))) {
        throw new TypeError('Invalid editor context')
      }
      let selectionSummary: Record<string, unknown> | undefined
      if (value.selectionSummary !== undefined) {
        const summary = value.selectionSummary
        if (!isPlainRecord(summary)
          || (summary.count !== undefined && (!Number.isSafeInteger(summary.count) || (summary.count as number) < 0))
          || (summary.kinds !== undefined && (!Array.isArray(summary.kinds) || summary.kinds.length > 32
            || !summary.kinds.every((kind) => typeof kind === 'string' && kind.length <= 64)))
          || (summary.hasSelection !== undefined && typeof summary.hasSelection !== 'boolean')) {
          throw new TypeError('Invalid selection summary')
        }
        selectionSummary = {
          ...(summary.count !== undefined ? { count: summary.count } : {}),
          ...(summary.kinds !== undefined ? { kinds: summary.kinds } : {}),
          ...(summary.hasSelection !== undefined ? { hasSelection: summary.hasSelection } : {}),
        }
      }
      // AGENT-MCP-02：`operationIds` 不直接透传。Host 自报清单必须与 Capability Registry
      // 按当前状态推导出的清单**取交集**，防止公布一个实际不可用的操作
      // （例如没有选中对象却公布 propose_cutout，Agent 调用后才失败）。
      const registryState = {
        scope,
        selectionCount: typeof selectionSummary?.count === 'number' ? selectionSummary.count : 0,
        // 素材可用性由 Host 在 projection 里以布尔并入；缺省视为不可用（fail closed）。
        hasSourceAsset: value.hasSourceAsset === true,
        hasMaskAsset: value.hasMaskAsset === true,
        hasActiveProposal: value.hasActiveProposal === true,
        hasActiveJob: value.hasActiveJob === true,
        assetsAuthorized: value.assetsAuthorized !== false,
      }
      return {
        documentId: value.documentId,
        documentRevision: value.documentRevision,
        scope,
        operationIds: [...intersectWithHostClaims(registryState, value.operationIds)],
        ...(selectionSummary ? { selectionSummary } : {}),
      }
    }
    case 'editor.preview_patch': {
      if (typeof value.proposalId !== 'string' || value.proposalId.length < 1 || value.proposalId.length > 128
        || hasControlCharacters(value.proposalId)) throw new TypeError('Invalid preview identity')
      const previewAsset = value.previewAsset === undefined ? undefined : sanitizeAssetRef(value.previewAsset)
      if (value.previewAsset !== undefined && !previewAsset) throw new TypeError('Invalid preview asset')
      let diffSummary: Record<string, unknown> | undefined
      if (value.diffSummary !== undefined) {
        const diff = value.diffSummary
        if (!isPlainRecord(diff)
          || (diff.added !== undefined && (!Number.isSafeInteger(diff.added) || (diff.added as number) < 0))
          || (diff.updated !== undefined && (!Number.isSafeInteger(diff.updated) || (diff.updated as number) < 0))
          || (diff.removed !== undefined && (!Number.isSafeInteger(diff.removed) || (diff.removed as number) < 0))) {
          throw new TypeError('Invalid diff summary')
        }
        diffSummary = {
          ...(diff.added !== undefined ? { added: diff.added } : {}),
          ...(diff.updated !== undefined ? { updated: diff.updated } : {}),
          ...(diff.removed !== undefined ? { removed: diff.removed } : {}),
        }
      }
      return { proposalId: value.proposalId, ...(previewAsset ? { previewAsset } : {}), ...(diffSummary ? { diffSummary } : {}) }
    }
    case 'editor.get_job': {
      const states = ['running', 'preview', 'accepted', 'rejected', 'cancelled', 'failed', 'expired', 'unavailable']
      if (typeof value.jobId !== 'string' || value.jobId.length < 1 || value.jobId.length > 128
        || hasControlCharacters(value.jobId) || !states.includes(String(value.status))) throw new TypeError('Invalid job status')
      if (value.progress !== undefined && (!Number.isFinite(value.progress) || (value.progress as number) < 0 || (value.progress as number) > 1)) {
        throw new TypeError('Invalid job progress')
      }
      return { jobId: value.jobId, status: value.status, ...(value.progress !== undefined ? { progress: value.progress } : {}) }
    }
    case 'editor.reject_patch':
      if (typeof value.proposalId !== 'string' || value.proposalId.length < 1 || value.proposalId.length > 128
        || hasControlCharacters(value.proposalId) || value.status !== 'rejected') throw new TypeError('Invalid rejection result')
      return { proposalId: value.proposalId, status: 'rejected' }
    case 'editor.propose_cutout':
    case 'editor.propose_mask_refine':
      throw new TypeError('Proposal result is projected separately')
  }
}

function responseError<T>(requestId: string, code: 'UNAUTHENTICATED' | 'SESSION_EXPIRED' | 'WRONG_DOCUMENT' | 'STALE_REVISION' | 'SCOPE_DENIED' | 'UNSUPPORTED_OPERATION' | 'INVALID_ARGUMENT' | 'EDITOR_UNAVAILABLE', retryable = false): EditorAgentResponse<T> {
  return {
    protocolVersion: EDITOR_AGENT_BRIDGE_VERSION,
    requestId,
    ok: false,
    error: { code, retryable },
  }
}

/**
 * In-process Host dispatcher. A network gateway should authenticate before
 * calling this class and provide the trusted principal out-of-band. Sessions
 * keep their live Host handle private and contain no browser image bytes.
 */
export class EditorAgentBridgeRuntime {
  private readonly sessions = new Map<string, ActiveSession>()

  openSession(
    input: {
      readonly ownerId: string
      readonly agentRunId: string
      readonly documentId: string
      readonly documentRevision: number
      readonly scope: EditorAgentScope
      readonly ttlMs?: number
    },
    host: EditorAgentHost,
  ): EditorAgentSessionTicket {
    const now = Date.now()
    this.pruneExpiredSessions(now)
    const snapshot = host.getSnapshot()
    const requestedScope = sanitizeScope(input.scope)
    const snapshotScope = sanitizeScope(snapshot.scope)
    if (
      !input.ownerId || input.ownerId.length > 255 || hasControlCharacters(input.ownerId)
      || !input.agentRunId || input.agentRunId.length > 128 || hasControlCharacters(input.agentRunId)
      || !input.documentId || input.documentId.length > 256 || hasControlCharacters(input.documentId)
      || !Number.isSafeInteger(input.documentRevision) || input.documentRevision < 0
    ) {
      throw new TypeError('Editor Agent session identity is invalid')
    }
    const ttlMs = input.ttlMs ?? DEFAULT_SESSION_TTL_MS
    if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0 || ttlMs > MAX_SESSION_TTL_MS) {
      throw new TypeError('Editor Agent session lifetime must be between 1ms and 15 minutes')
    }
    if (
      !requestedScope || !snapshotScope
      || snapshot.documentId !== input.documentId
      || snapshot.documentRevision !== input.documentRevision
      || !sameScope(snapshotScope, requestedScope)
    ) {
      throw new TypeError('Editor Agent session must match the active Host snapshot')
    }
    if (this.sessions.size >= MAX_ACTIVE_SESSIONS) {
      throw new Error('Editor Agent session capacity has been reached')
    }
    const sessionId = globalThis.crypto.randomUUID()
    if (this.sessions.has(sessionId)) throw new TypeError('Editor Agent session id collision')
    const descriptor: ActiveEditorAgentSession = Object.freeze({
      sessionId,
      ownerId: input.ownerId,
      agentRunId: input.agentRunId,
      documentId: input.documentId,
      documentRevision: input.documentRevision,
      scope: Object.freeze(requestedScope),
      expiresAt: new Date(now + ttlMs).toISOString(),
    })
    this.sessions.set(sessionId, {
      descriptor,
      host,
      inFlight: new Map(),
      seenRequestIds: new Set(),
    })
    // Project the public ticket explicitly: both identity bindings are Host
    // authorization state and must never escape with the session handle.
    return Object.freeze({
      sessionId: descriptor.sessionId,
      documentId: descriptor.documentId,
      documentRevision: descriptor.documentRevision,
      scope: descriptor.scope,
      expiresAt: descriptor.expiresAt,
    })
  }

  async execute<T = unknown>(request: EditorAgentRequest, trusted: EditorAgentTrustedCall): Promise<EditorAgentResponse<T | EditorAgentProposal>> {
    // Invalid requests may still carry an attacker-controlled identifier;
    // cap the echoed value before constructing the protocol error response.
    const requestId = request && typeof request.requestId === 'string'
      ? request.requestId.slice(0, 128)
      : ''
    if (!validateEditorAgentRequest(request)) return responseError(requestId, 'INVALID_ARGUMENT')
    const active = this.sessions.get(request.sessionId)
    if (!active) return responseError(requestId, 'SESSION_EXPIRED')
    if (
      !trusted?.ownerId || trusted.ownerId !== active.descriptor.ownerId
      || !trusted.agentRunId || trusted.agentRunId !== active.descriptor.agentRunId
    ) return responseError(requestId, 'UNAUTHENTICATED')
    if (Date.parse(active.descriptor.expiresAt) <= Date.now()) {
      this.closeSession(request.sessionId)
      return responseError(requestId, 'SESSION_EXPIRED')
    }
    if (active.seenRequestIds.has(requestId)) return responseError(requestId, 'INVALID_ARGUMENT')
    if (active.seenRequestIds.size >= MAX_SESSION_REQUESTS || active.inFlight.size >= MAX_IN_FLIGHT_REQUESTS) {
      return responseError(requestId, 'INVALID_ARGUMENT', true)
    }
    if (
      !trusted.agentRunId || trusted.agentRunId.length > 128 || hasControlCharacters(trusted.agentRunId)
      || !trusted.skillId || trusted.skillId.length > 128 || hasControlCharacters(trusted.skillId)
    ) {
      return responseError(requestId, 'UNAUTHENTICATED')
    }
    if (request.documentId !== active.descriptor.documentId || request.documentId !== active.host.getSnapshot().documentId) {
      return responseError(requestId, 'WRONG_DOCUMENT')
    }
    const snapshot = active.host.getSnapshot()
    if (request.documentRevision !== active.descriptor.documentRevision || request.documentRevision !== snapshot.documentRevision) {
      return responseError(requestId, 'STALE_REVISION')
    }
    if (!sameScope(request.scope, active.descriptor.scope) || !sameScope(request.scope, snapshot.scope)) {
      return responseError(requestId, 'SCOPE_DENIED')
    }

    const controller = new AbortController()
    active.seenRequestIds.add(requestId)
    active.inFlight.set(requestId, controller)
    let dispatchedResult: unknown
    let hasDispatchedResult = false
    try {
      const result = await this.dispatch(
        active.host, request.operation, request.inputs, request.scope, controller.signal,
      )
      dispatchedResult = result
      hasDispatchedResult = true
      if (controller.signal.aborted) {
        discardHostResult(active.host, result)
        hasDispatchedResult = false
        return responseError(requestId, 'SESSION_EXPIRED')
      }
      const after = active.host.getSnapshot()
      if (after.documentId !== request.documentId) {
        discardHostResult(active.host, result)
        hasDispatchedResult = false
        return responseError(requestId, 'WRONG_DOCUMENT')
      }
      if (after.documentRevision !== request.documentRevision) {
        discardHostResult(active.host, result)
        hasDispatchedResult = false
        return responseError(requestId, 'STALE_REVISION')
      }
      if (!sameScope(after.scope, request.scope)) {
        discardHostResult(active.host, result)
        hasDispatchedResult = false
        return responseError(requestId, 'SCOPE_DENIED')
      }

      let safeResult: unknown = result
      if (request.operation === 'editor.propose_cutout' || request.operation === 'editor.propose_mask_refine') {
        if (!isProposalForRequest(result, request)) {
          discardHostResult(active.host, result)
          hasDispatchedResult = false
          return responseError(requestId, 'EDITOR_UNAVAILABLE')
        }
        const proposal = result
        const proposalScope = sanitizeScope(proposal.scope)
        const previewAsset = proposal.previewAsset === undefined
          ? undefined
          : sanitizeAssetRef(proposal.previewAsset)
        if (proposal.previewAsset !== undefined && !previewAsset) {
          discardHostResult(active.host, result)
          hasDispatchedResult = false
          return responseError(requestId, 'EDITOR_UNAVAILABLE')
        }
        safeResult = {
          proposalId: proposal.proposalId,
          documentId: proposal.documentId,
          baseRevision: proposal.baseRevision,
          scope: proposalScope!,
          status: proposal.status,
          ...(previewAsset ? { previewAsset } : {}),
          provenance: {
            agentRunId: trusted.agentRunId,
            skillId: trusted.skillId,
          },
          requiresUserAcceptance: true,
        } satisfies EditorAgentProposal
      } else {
        try {
          safeResult = projectHostResult(request.operation, sanitizeHostResult(result))
          if (request.operation === 'editor.get_context') {
            const context = safeResult as { documentId: string; documentRevision: number; scope: EditorAgentScope }
            if (context.documentId !== request.documentId || context.documentRevision !== request.documentRevision
              || !sameScope(context.scope, request.scope)) throw new TypeError('Context does not match the active request')
          }
          if (request.operation === 'editor.preview_patch' || request.operation === 'editor.reject_patch') {
            const proposalId = request.inputs.proposalId
            if (typeof proposalId !== 'string' || !proposalId
              || (safeResult as { proposalId: string }).proposalId !== proposalId) {
              throw new TypeError('Proposal result does not match the request')
            }
          }
          if (request.operation === 'editor.get_job') {
            const jobId = request.inputs.jobId
            if (typeof jobId !== 'string' || !jobId || (safeResult as { jobId: string }).jobId !== jobId) {
              throw new TypeError('Job result does not match the request')
            }
          }
        } catch {
          discardHostResult(active.host, result)
          hasDispatchedResult = false
          return responseError(requestId, 'EDITOR_UNAVAILABLE')
        }
      }
      return { protocolVersion: EDITOR_AGENT_BRIDGE_VERSION, requestId, ok: true, result: safeResult as T }
    } catch {
      if (hasDispatchedResult) discardHostResult(active.host, dispatchedResult)
      return responseError(requestId, 'EDITOR_UNAVAILABLE', true)
    } finally {
      active.inFlight.delete(requestId)
    }
  }

  closeSession(sessionId: string): void {
    const active = this.sessions.get(sessionId)
    if (!active) return
    this.sessions.delete(sessionId)
    for (const controller of active.inFlight.values()) controller.abort()
    active.inFlight.clear()
  }

  /** Revoke every Host session owned by a user, e.g. on logout or access revocation. */
  closeOwner(ownerId: string): number {
    if (!ownerId) return 0
    return this.closeMatchingSessions((active) => active.descriptor.ownerId === ownerId)
  }

  /** Revoke one user's sessions when its Agent run is cancelled or reaches a terminal state. */
  closeAgentRun(ownerId: string, agentRunId: string): number {
    if (!ownerId || !agentRunId) return 0
    return this.closeMatchingSessions((active) =>
      active.descriptor.ownerId === ownerId && active.descriptor.agentRunId === agentRunId,
    )
  }

  /** Abort and release all sessions when the Host runtime itself is disposed. */
  closeAll(): number {
    return this.closeMatchingSessions(() => true)
  }

  private closeMatchingSessions(matches: (active: ActiveSession) => boolean): number {
    let closed = 0
    for (const [sessionId, active] of this.sessions) {
      if (!matches(active)) continue
      this.closeSession(sessionId)
      closed += 1
    }
    return closed
  }

  private pruneExpiredSessions(now: number): void {
    for (const [sessionId, active] of this.sessions) {
      if (Date.parse(active.descriptor.expiresAt) <= now) this.closeSession(sessionId)
    }
  }

  private dispatch(
    host: EditorAgentHost,
    operation: EditorAgentOperation,
    inputs: Readonly<Record<string, unknown>>,
    scope: EditorAgentScope,
    signal: AbortSignal,
  ): Promise<unknown> {
    switch (operation) {
      case 'editor.get_context': return host.getContext(scope, signal)
      case 'editor.propose_cutout': return host.proposeCutout(inputs, signal)
      case 'editor.propose_mask_refine': return host.proposeMaskRefine(inputs, signal)
      case 'editor.preview_patch': return host.previewPatch(inputs, signal)
      case 'editor.reject_patch': return host.rejectPatch(inputs, signal)
      case 'editor.get_job': return host.getJob(inputs, signal)
    }
  }
}
