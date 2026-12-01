/**
 * AGENT-MCP-02：动态 Capability Registry。
 *
 * 核心断言：**公布了就必须真的可用，不可用就不能公布**。
 * 因此每个筛选维度都同时验证"满足时公布"与"不满足时不公布"。
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import type { EditorAgentOperation, EditorAgentScope } from '../../src/react/agent/bridge-contract.js'
import {
  EDITOR_AGENT_CAPABILITIES,
  EDITOR_AGENT_CAPABILITY_SCHEMA_VERSION,
  findCapability,
  intersectWithHostClaims,
  isCapabilityEnabled,
  listCapabilities,
  resolveOperationIds,
  type EditorAgentCapabilityState,
} from '../../src/react/agent/capability-registry.js'

const DOCUMENT_SCOPE: EditorAgentScope = { kind: 'document' }
const MASK_SCOPE: EditorAgentScope = { kind: 'mask', layerId: 'layer-1', sessionRevision: 1 }

/** 一切齐备的状态（用于验证"上限"）。 */
function fullState(overrides: Partial<EditorAgentCapabilityState> = {}): EditorAgentCapabilityState {
  return {
    scope: MASK_SCOPE,
    selectionCount: 1,
    hasSourceAsset: true,
    hasMaskAsset: true,
    hasActiveProposal: true,
    hasActiveJob: true,
    pixelCount: 1000,
    assetsAuthorized: true,
    ...overrides,
  }
}

describe('capability inventory', () => {
  it('declares every operation exactly once', () => {
    const ids = EDITOR_AGENT_CAPABILITIES.map((capability) => capability.operationId)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('stays in sync with the bridge operation union', () => {
    // 从契约源码里抽出 operation 联合类型，防止"类型加了但 Registry 忘了加"。
    const source = readFileSync(new URL('../../src/react/agent/bridge-contract.ts', import.meta.url), 'utf8')
    const union = /export type EditorAgentOperation =([\s\S]*?)\n\n/.exec(source)?.[1] ?? ''
    const declared = [...union.matchAll(/'([^']+)'/g)].map((match) => match[1]!).sort()
    const registered = EDITOR_AGENT_CAPABILITIES.map((capability) => capability.operationId).sort()
    expect(registered).toEqual(declared)
  })

  it('uses one schema version for every capability', () => {
    for (const capability of EDITOR_AGENT_CAPABILITIES) {
      expect(capability.schemaVersion).toBe(EDITOR_AGENT_CAPABILITY_SCHEMA_VERSION)
    }
  })

  it('never publishes an accept or generic execute capability', () => {
    const ids = EDITOR_AGENT_CAPABILITIES.map((capability) => capability.operationId)
    expect(ids.some((id) => id.includes('accept'))).toBe(false)
    expect(ids.some((id) => id.includes('execute'))).toBe(false)
  })

  it('exposes helpers over the frozen list', () => {
    expect(listCapabilities()).toBe(EDITOR_AGENT_CAPABILITIES)
    expect(findCapability('editor.get_context')?.access).toBe('read')
    expect(findCapability('editor.nope')).toBeUndefined()
  })
})

describe('resolveOperationIds — scope', () => {
  it('publishes mask refine only in mask scope', () => {
    expect(resolveOperationIds(fullState({ scope: MASK_SCOPE }))).toContain('editor.propose_mask_refine')
    expect(resolveOperationIds(fullState({ scope: DOCUMENT_SCOPE }))).not.toContain('editor.propose_mask_refine')
  })

  it('always publishes get_context so the agent can read state', () => {
    for (const scope of [DOCUMENT_SCOPE, MASK_SCOPE]) {
      expect(resolveOperationIds(fullState({ scope }))).toContain('editor.get_context')
    }
    // 即使一切都很差的空状态，也仍能读上下文。
    expect(resolveOperationIds({
      scope: DOCUMENT_SCOPE,
      selectionCount: 0,
      hasSourceAsset: false,
      hasMaskAsset: false,
      hasActiveProposal: false,
      hasActiveJob: false,
    })).toEqual(['editor.get_context'])
  })
})

describe('resolveOperationIds — selection and assets', () => {
  it('withholds cutout without a selection', () => {
    expect(resolveOperationIds(fullState({ selectionCount: 0 }))).not.toContain('editor.propose_cutout')
    expect(resolveOperationIds(fullState({ selectionCount: 1 }))).toContain('editor.propose_cutout')
  })

  it('withholds cutout when the selected layer has no readable source', () => {
    expect(resolveOperationIds(fullState({ hasSourceAsset: false }))).not.toContain('editor.propose_cutout')
  })

  it('requires both source and mask for mask refine', () => {
    expect(resolveOperationIds(fullState({ hasMaskAsset: false }))).not.toContain('editor.propose_mask_refine')
    expect(resolveOperationIds(fullState({ hasSourceAsset: false }))).not.toContain('editor.propose_mask_refine')
    expect(resolveOperationIds(fullState({ hasSourceAsset: true, hasMaskAsset: true })))
      .toContain('editor.propose_mask_refine')
  })

  it('fails closed for every asset-dependent capability when assets are not authorized', () => {
    const unauthorized = resolveOperationIds(fullState({ assetsAuthorized: false }))
    expect(unauthorized).not.toContain('editor.propose_cutout')
    expect(unauthorized).not.toContain('editor.propose_mask_refine')
    // 只读能力不受素材授权影响。
    expect(unauthorized).toContain('editor.get_context')
  })
})

describe('resolveOperationIds — proposal and job lifecycle', () => {
  it('publishes preview/reject only while a proposal is active', () => {
    const withoutProposal = resolveOperationIds(fullState({ hasActiveProposal: false }))
    expect(withoutProposal).not.toContain('editor.preview_patch')
    expect(withoutProposal).not.toContain('editor.reject_patch')

    const withProposal = resolveOperationIds(fullState({ hasActiveProposal: true }))
    expect(withProposal).toContain('editor.preview_patch')
    expect(withProposal).toContain('editor.reject_patch')
  })

  it('publishes get_job only while a job is active', () => {
    expect(resolveOperationIds(fullState({ hasActiveJob: false }))).not.toContain('editor.get_job')
    expect(resolveOperationIds(fullState({ hasActiveJob: true }))).toContain('editor.get_job')
  })
})

describe('resolveOperationIds — budget', () => {
  it('honours a pixel budget when the capability declares one', () => {
    const capability = {
      operationId: 'editor.propose_cutout' as const,
      schemaVersion: 1,
      access: 'billable-proposal' as const,
      requirements: { maxPixels: 500 },
      idempotency: 'attempt-id' as const,
    }
    expect(isCapabilityEnabled(capability, fullState({ pixelCount: 400 }))).toBe(true)
    expect(isCapabilityEnabled(capability, fullState({ pixelCount: 5000 }))).toBe(false)
    // 未知像素数不应因预算被误杀。
    expect(isCapabilityEnabled(capability, fullState({ pixelCount: undefined }))).toBe(true)
    // 非法像素数按超预算处理（fail closed）。
    expect(isCapabilityEnabled(capability, fullState({ pixelCount: Number.NaN }))).toBe(false)
  })
})

describe('determinism', () => {
  it('is order-stable for the same state', () => {
    const first = resolveOperationIds(fullState())
    const second = resolveOperationIds(fullState())
    expect(second).toEqual(first)
    // 顺序应与声明顺序一致。
    expect([...first]).toEqual(EDITOR_AGENT_CAPABILITIES
      .map((capability) => capability.operationId)
      .filter((id) => first.includes(id as EditorAgentOperation)))
  })
})

describe('intersectWithHostClaims', () => {
  it('never publishes an operation the registry considers unavailable', () => {
    // Host 声称能做 cutout，但没有选中对象 ⇒ 不能公布。
    const state = fullState({ selectionCount: 0 })
    const claimed = ['editor.get_context', 'editor.propose_cutout']
    expect(intersectWithHostClaims(state, claimed)).toEqual(['editor.get_context'])
  })

  it('converges when the host claims less than the registry allows', () => {
    const state = fullState()
    expect(intersectWithHostClaims(state, ['editor.get_context'])).toEqual(['editor.get_context'])
  })

  it('drops unknown operations a stale or hostile host might report', () => {
    const state = fullState()
    const claimed = ['editor.get_context', 'editor.executeArbitraryScript', 'editor.accept_patch']
    expect(intersectWithHostClaims(state, claimed)).toEqual(['editor.get_context'])
  })

  it('keeps the host order so callers can diff against what the host sent', () => {
    const state = fullState()
    const claimed = ['editor.get_job', 'editor.get_context']
    expect(intersectWithHostClaims(state, claimed)).toEqual(['editor.get_job', 'editor.get_context'])
  })
})
