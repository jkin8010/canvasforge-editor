import { describe, expect, it, vi } from 'vitest'

import {
  EDITOR_AGENT_BRIDGE_VERSION,
  validateEditorAgentRequest,
  type EditorAgentRequest,
} from '../../src/react/agent/bridge-contract.js'
import {
  EditorAgentBridgeRuntime,
  type EditorAgentHost,
} from '../../src/react/agent/bridge-runtime.js'

const snapshot = {
  documentId: 'doc-1',
  documentRevision: 4,
  scope: { kind: 'document' as const },
}

function request(overrides: Partial<EditorAgentRequest> = {}): EditorAgentRequest {
  return {
    protocolVersion: EDITOR_AGENT_BRIDGE_VERSION,
    requestId: 'request-1',
    sessionId: 'session-1',
    documentId: snapshot.documentId,
    documentRevision: snapshot.documentRevision,
    scope: snapshot.scope,
    operation: 'editor.get_context',
    inputs: {},
    ...overrides,
  }
}

function createHost(overrides: Partial<EditorAgentHost> = {}): EditorAgentHost {
  return {
    getSnapshot: () => snapshot,
    getContext: vi.fn(async () => ({
      documentId: snapshot.documentId,
      documentRevision: snapshot.documentRevision,
      scope: snapshot.scope,
      operationIds: ['editor.get_context', 'editor.propose_cutout'],
      selectionSummary: { count: 2, kinds: ['raster'], hasSelection: true },
      ownerId: 'must-not-leak',
      assetBytes: 'must-not-leak',
    })),
    proposeCutout: vi.fn(),
    proposeMaskRefine: vi.fn(),
    previewPatch: vi.fn(),
    rejectPatch: vi.fn(),
    getJob: vi.fn(),
    ...overrides,
  }
}

describe('Editor Agent Bridge v1', () => {
  it('rejects unknown fields, prototype keys, and oversized JSON inputs', () => {
    expect(validateEditorAgentRequest(request())).toBe(true)
    expect(validateEditorAgentRequest({ ...request(), ownerId: 'untrusted' })).toBe(false)
    expect(validateEditorAgentRequest(request({ inputs: JSON.parse('{"__proto__":{"polluted":true}}') }))).toBe(false)
    expect(validateEditorAgentRequest(request({ inputs: { prompt: 'x'.repeat(65_537) } }))).toBe(false)
  })

  it('issues an opaque ticket and projects only bounded context fields', async () => {
    const runtime = new EditorAgentBridgeRuntime()
    const host = createHost()
    const ticket = runtime.openSession({
      ownerId: 'owner-1',
      agentRunId: 'run-1',
      documentId: snapshot.documentId,
      documentRevision: snapshot.documentRevision,
      scope: snapshot.scope,
    }, host)

    expect(ticket).not.toHaveProperty('ownerId')
    expect(ticket).not.toHaveProperty('agentRunId')
    const result = await runtime.execute(request({ sessionId: ticket.sessionId }), {
      ownerId: 'owner-1',
      agentRunId: 'run-1',
      skillId: 'editor-assistant',
    })

    expect(result).toMatchObject({ ok: true, result: { documentId: 'doc-1', documentRevision: 4 } })
    if (result.ok) {
      expect(result.result).not.toHaveProperty('ownerId')
      expect(result.result).not.toHaveProperty('assetBytes')
      expect(result.result).toHaveProperty('selectionSummary.hasSelection', true)
    }
  })

  it('requires Host-authenticated owner and run identity and rejects replayed request IDs', async () => {
    const runtime = new EditorAgentBridgeRuntime()
    const ticket = runtime.openSession({
      ownerId: 'owner-1',
      agentRunId: 'run-1',
      documentId: snapshot.documentId,
      documentRevision: snapshot.documentRevision,
      scope: snapshot.scope,
    }, createHost())
    const value = request({ sessionId: ticket.sessionId })

    await expect(runtime.execute(value, { ownerId: 'owner-2', agentRunId: 'run-1', skillId: 'skill' }))
      .resolves.toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } })
    await expect(runtime.execute(value, { ownerId: 'owner-1', agentRunId: 'run-1', skillId: 'skill' }))
      .resolves.toMatchObject({ ok: true })
    await expect(runtime.execute(value, { ownerId: 'owner-1', agentRunId: 'run-1', skillId: 'skill' }))
      .resolves.toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } })
  })

  it('discards results that arrive after the document revision changes', async () => {
    const runtime = new EditorAgentBridgeRuntime()
    let resolveContext!: (value: Readonly<Record<string, unknown>>) => void
    const discardResult = vi.fn()
    const host = createHost({
      getContext: () => new Promise((resolve) => { resolveContext = resolve }),
      discardResult,
    })
    const ticket = runtime.openSession({
      ownerId: 'owner-1',
      agentRunId: 'run-1',
      documentId: snapshot.documentId,
      documentRevision: snapshot.documentRevision,
      scope: snapshot.scope,
    }, host)
    const pending = runtime.execute(request({ sessionId: ticket.sessionId }), {
      ownerId: 'owner-1',
      agentRunId: 'run-1',
      skillId: 'skill',
    })
    await Promise.resolve()
    snapshot.documentRevision += 1
    resolveContext({ documentId: snapshot.documentId, documentRevision: 4, scope: snapshot.scope, operationIds: [] })

    await expect(pending).resolves.toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } })
    expect(discardResult).toHaveBeenCalledOnce()
    snapshot.documentRevision = 4
  })

  it('discards a dispatched result when the completion snapshot cannot be read', async () => {
    const runtime = new EditorAgentBridgeRuntime()
    let snapshotReads = 0
    const discardResult = vi.fn()
    const host = createHost({
      getSnapshot: () => {
        snapshotReads += 1
        if (snapshotReads === 4) throw new Error('Host snapshot unavailable')
        return snapshot
      },
      discardResult,
    })
    const ticket = runtime.openSession({
      ownerId: 'owner-1',
      agentRunId: 'run-1',
      documentId: snapshot.documentId,
      documentRevision: snapshot.documentRevision,
      scope: snapshot.scope,
    }, host)

    await expect(runtime.execute(request({ sessionId: ticket.sessionId }), {
      ownerId: 'owner-1',
      agentRunId: 'run-1',
      skillId: 'skill',
    })).resolves.toMatchObject({ ok: false, error: { code: 'EDITOR_UNAVAILABLE', retryable: true } })
    expect(discardResult).toHaveBeenCalledOnce()
  })

  it('aborts owner sessions and discards a late proposal without accepting it', async () => {
    const runtime = new EditorAgentBridgeRuntime()
    let resolveProposal!: (value: never) => void
    let signal: AbortSignal | undefined
    const discardResult = vi.fn()
    const host = createHost({
      proposeCutout: (_inputs, nextSignal) => {
        signal = nextSignal
        return new Promise((resolve) => { resolveProposal = resolve })
      },
      discardResult,
    })
    const ticket = runtime.openSession({
      ownerId: 'owner-1',
      agentRunId: 'run-1',
      documentId: snapshot.documentId,
      documentRevision: snapshot.documentRevision,
      scope: snapshot.scope,
    }, host)
    const pending = runtime.execute(request({
      sessionId: ticket.sessionId,
      operation: 'editor.propose_cutout',
    }), { ownerId: 'owner-1', agentRunId: 'run-1', skillId: 'skill' })
    await Promise.resolve()
    expect(runtime.closeOwner('owner-1')).toBe(1)
    expect(signal?.aborted).toBe(true)
    resolveProposal({
      proposalId: 'proposal-1',
      documentId: snapshot.documentId,
      baseRevision: snapshot.documentRevision,
      scope: snapshot.scope,
      status: 'preview',
    } as never)

    await expect(pending).resolves.toMatchObject({ ok: false, error: { code: 'SESSION_EXPIRED' } })
    expect(discardResult).toHaveBeenCalledOnce()
  })
})

/**
 * AGENT-MCP-01：隔离验收（editor 侧可做部分）。
 *
 * 跨服务项（Redis/worker 故障、多实例、Host 断连重连）需要宿主应用与 MCP 服务端
 * 侧配合，不在本文件范围；这里逐条锁住 **owner / run / document / scope 四重隔离**
 * 与票据生命周期，确保串线在 in-process 层就被拒绝。
 */
describe('Editor Agent Bridge isolation (AGENT-MCP-01)', () => {
  function runtimeWithHosts() {
    const runtime = new EditorAgentBridgeRuntime()
    const hostA = createHost({
      getSnapshot: () => ({ documentId: 'doc-A', documentRevision: 1, scope: { kind: 'document' as const } }),
      getContext: vi.fn(async () => ({
        documentId: 'doc-A', documentRevision: 1, scope: { kind: 'document' as const },
        operationIds: ['editor.get_context'], selectionSummary: { count: 0, kinds: [], hasSelection: false },
      })),
    })
    const hostB = createHost({
      getSnapshot: () => ({ documentId: 'doc-B', documentRevision: 1, scope: { kind: 'document' as const } }),
      getContext: vi.fn(async () => ({
        documentId: 'doc-B', documentRevision: 1, scope: { kind: 'document' as const },
        operationIds: ['editor.get_context'], selectionSummary: { count: 0, kinds: [], hasSelection: false },
      })),
    })
    return { runtime, hostA, hostB }
  }

  function ticketFor(runtime: EditorAgentBridgeRuntime, host: EditorAgentHost, overrides: {
    ownerId?: string; agentRunId?: string; documentId?: string; documentRevision?: number
  } = {}) {
    const documentId = overrides.documentId ?? 'doc-A'
    const documentRevision = overrides.documentRevision ?? 1
    return runtime.openSession({
      ownerId: overrides.ownerId ?? 'owner-1',
      agentRunId: overrides.agentRunId ?? 'run-1',
      documentId,
      documentRevision,
      scope: { kind: 'document' },
    }, host)
  }

  it('keeps two owners on the same document isolated from each other', async () => {
    const { runtime, hostA } = runtimeWithHosts()
    const ticketOwner1 = ticketFor(runtime, hostA, { ownerId: 'owner-1' })
    const ticketOwner2 = ticketFor(runtime, hostA, { ownerId: 'owner-2' })

    // owner-2 不能用 owner-1 的 session。
    await expect(runtime.execute(request({ sessionId: ticketOwner1.sessionId, documentId: 'doc-A', documentRevision: 1 }), {
      ownerId: 'owner-2', agentRunId: 'run-1', skillId: 'skill',
    })).resolves.toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } })

    // 各自的 session 各自可用。
    await expect(runtime.execute(request({ sessionId: ticketOwner2.sessionId, documentId: 'doc-A', documentRevision: 1 }), {
      ownerId: 'owner-2', agentRunId: 'run-1', skillId: 'skill',
    })).resolves.toMatchObject({ ok: true })
  })

  it('keeps two agent runs of the same owner isolated', async () => {
    const { runtime, hostA } = runtimeWithHosts()
    const runOne = ticketFor(runtime, hostA, { agentRunId: 'run-1' })
    const runTwo = ticketFor(runtime, hostA, { agentRunId: 'run-2' })

    // run-2 不能复用 run-1 的 session。
    await expect(runtime.execute(request({ sessionId: runOne.sessionId, documentId: 'doc-A', documentRevision: 1 }), {
      ownerId: 'owner-1', agentRunId: 'run-2', skillId: 'skill',
    })).resolves.toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } })

    await expect(runtime.execute(request({ sessionId: runTwo.sessionId, documentId: 'doc-A', documentRevision: 1 }), {
      ownerId: 'owner-1', agentRunId: 'run-2', skillId: 'skill',
    })).resolves.toMatchObject({ ok: true })
  })

  it('keeps sessions on different documents from crossing over', async () => {
    const { runtime, hostA, hostB } = runtimeWithHosts()
    const onA = ticketFor(runtime, hostA, { documentId: 'doc-A' })
    const onB = ticketFor(runtime, hostB, { documentId: 'doc-B' })

    // 拿 doc-A 的 session 去操作 doc-B，必须被 WRONG_DOCUMENT 拒绝。
    await expect(runtime.execute(request({
      sessionId: onA.sessionId, documentId: 'doc-B', documentRevision: 1,
    }), { ownerId: 'owner-1', agentRunId: 'run-1', skillId: 'skill' }))
      .resolves.toMatchObject({ ok: false, error: { code: 'WRONG_DOCUMENT' } })

    await expect(runtime.execute(request({
      sessionId: onB.sessionId, documentId: 'doc-B', documentRevision: 1,
    }), { ownerId: 'owner-1', agentRunId: 'run-1', skillId: 'skill' }))
      .resolves.toMatchObject({ ok: true })
  })

  it('closes only the targeted owner and leaves other owners usable', async () => {
    const { runtime, hostA } = runtimeWithHosts()
    const owner1 = ticketFor(runtime, hostA, { ownerId: 'owner-1' })
    const owner2 = ticketFor(runtime, hostA, { ownerId: 'owner-2' })

    expect(runtime.closeOwner('owner-1')).toBe(1)

    await expect(runtime.execute(request({ sessionId: owner1.sessionId, documentId: 'doc-A', documentRevision: 1 }), {
      ownerId: 'owner-1', agentRunId: 'run-1', skillId: 'skill',
    })).resolves.toMatchObject({ ok: false, error: { code: 'SESSION_EXPIRED' } })

    // 撤销 owner-1 不得影响 owner-2。
    await expect(runtime.execute(request({ sessionId: owner2.sessionId, documentId: 'doc-A', documentRevision: 1 }), {
      ownerId: 'owner-2', agentRunId: 'run-1', skillId: 'skill',
    })).resolves.toMatchObject({ ok: true })
  })

  it('closes only the targeted run and leaves sibling runs usable', async () => {
    const { runtime, hostA } = runtimeWithHosts()
    const runOne = ticketFor(runtime, hostA, { agentRunId: 'run-1' })
    const runTwo = ticketFor(runtime, hostA, { agentRunId: 'run-2' })

    expect(runtime.closeAgentRun('owner-1', 'run-1')).toBe(1)

    await expect(runtime.execute(request({ sessionId: runOne.sessionId, documentId: 'doc-A', documentRevision: 1 }), {
      ownerId: 'owner-1', agentRunId: 'run-1', skillId: 'skill',
    })).resolves.toMatchObject({ ok: false, error: { code: 'SESSION_EXPIRED' } })

    await expect(runtime.execute(request({ sessionId: runTwo.sessionId, documentId: 'doc-A', documentRevision: 1 }), {
      ownerId: 'owner-1', agentRunId: 'run-2', skillId: 'skill',
    })).resolves.toMatchObject({ ok: true })
  })

  it('refuses a session whose scope does not match the Host document scope', () => {
    const runtime = new EditorAgentBridgeRuntime()
    // Host 当前是 document scope，客户端却申请 mask scope —— 必须拒绝，不能"降级放行"。
    expect(() => runtime.openSession({
      ownerId: 'owner-1',
      agentRunId: 'run-1',
      documentId: snapshot.documentId,
      documentRevision: snapshot.documentRevision,
      scope: { kind: 'mask', layerId: 'layer-1', sessionRevision: 1 },
    }, createHost())).toThrow()
  })

  it('rejects a ticket request whose revision is not a safe integer', () => {
    const runtime = new EditorAgentBridgeRuntime()
    for (const revision of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 10]) {
      expect(() => runtime.openSession({
        ownerId: 'owner-1', agentRunId: 'run-1', documentId: 'doc-1',
        documentRevision: revision, scope: { kind: 'document' },
      }, createHost())).toThrow()
    }
  })
})

/**
 * AGENT-MCP-02：`operationIds` 不再原样透传，而是与 Capability Registry 取交集。
 */
describe('Editor Agent Bridge capability registry (AGENT-MCP-02)', () => {
  function hostClaiming(operationIds: readonly string[], extra: Record<string, unknown> = {}) {
    return createHost({
      getContext: vi.fn(async () => ({
        documentId: snapshot.documentId,
        documentRevision: snapshot.documentRevision,
        scope: snapshot.scope,
        operationIds,
        selectionSummary: { count: 0, kinds: [], hasSelection: false },
        ...extra,
      })),
    })
  }

  async function contextFrom(host: EditorAgentHost) {
    const runtime = new EditorAgentBridgeRuntime()
    const ticket = runtime.openSession({
      ownerId: 'owner-1',
      agentRunId: 'run-1',
      documentId: snapshot.documentId,
      documentRevision: snapshot.documentRevision,
      scope: snapshot.scope,
    }, host)
    const result = await runtime.execute(request({ sessionId: ticket.sessionId }), {
      ownerId: 'owner-1', agentRunId: 'run-1', skillId: 'skill',
    })
    expect(result.ok).toBe(true)
    return (result as { ok: true; result: { operationIds: string[] } }).result.operationIds
  }

  it('drops a claimed capability that the current state does not support', async () => {
    // Host 声称能抠图，但没有任何选中对象 ⇒ 不得公布。
    const ids = await contextFrom(hostClaiming(['editor.get_context', 'editor.propose_cutout']))
    expect(ids).toEqual(['editor.get_context'])
  })

  it('keeps a claimed capability that the state does support', async () => {
    const host = createHost({
      getContext: vi.fn(async () => ({
        documentId: snapshot.documentId,
        documentRevision: snapshot.documentRevision,
        scope: snapshot.scope,
        operationIds: ['editor.get_context', 'editor.propose_cutout'],
        selectionSummary: { count: 1, kinds: ['raster'], hasSelection: true },
        hasSourceAsset: true,
      })),
    })
    const ids = await contextFrom(host)
    expect(ids).toEqual(['editor.get_context', 'editor.propose_cutout'])
  })

  it('never surfaces an operation the host invented', async () => {
    const ids = await contextFrom(hostClaiming(['editor.get_context', 'editor.executeArbitraryScript']))
    expect(ids).toEqual(['editor.get_context'])
  })

  it('withholds mask refine in document scope even when the host claims it', async () => {
    const host = createHost({
      getContext: vi.fn(async () => ({
        documentId: snapshot.documentId,
        documentRevision: snapshot.documentRevision,
        scope: { kind: 'document' as const },
        operationIds: ['editor.get_context', 'editor.propose_mask_refine'],
        selectionSummary: { count: 1, kinds: ['raster'], hasSelection: true },
        hasSourceAsset: true,
        hasMaskAsset: true,
      })),
    })
    expect(await contextFrom(host)).toEqual(['editor.get_context'])
  })
})
