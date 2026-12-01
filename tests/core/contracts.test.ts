import { describe, expect, it } from 'vitest'

import {
  HistoryScopeManager,
  applyMaskToAlpha,
  calculateEffectiveMask,
  isAiJobCurrentInScope,
  isAiResultCurrent,
  validateMaskComposition,
} from '../../src/core/index.js'

describe('E1 contracts', () => {
  it('keeps overlay/display concerns separate from mask alpha composition', () => {
    expect(calculateEffectiveMask(0.25, {
      mode: 'luminance', enabled: true, inverted: false, strength: 0.5,
    }).value).toBeCloseTo(0.625)
    expect(applyMaskToAlpha(0.8, 0.25, {
      mode: 'luminance', enabled: true, inverted: false, strength: 0.5,
    })).toBeCloseTo(0.5)
    expect(() => validateMaskComposition({ mode: 'alpha', enabled: true, inverted: false, strength: 2 })).toThrow()
  })

  it('rejects an AI result after document, scope or source revision changes', () => {
    const request = {
      jobId: 'job-1', documentId: 'doc-1', capabilityId: 'cutout', providerId: 'mock',
      input: { assetId: 'asset-1', revision: 'r1' }, scope: { scopeId: 'document', sessionRevision: 2 },
      schemaVersion: 1, parameters: {},
    }
    expect(isAiResultCurrent(request, {
      documentId: 'doc-1', scopeId: 'document', sessionRevision: 2, input: { assetId: 'asset-1', revision: 'r1' },
    })).toBe(true)
    expect(isAiResultCurrent(request, {
      documentId: 'doc-2', scopeId: 'document', sessionRevision: 2, input: { assetId: 'asset-1', revision: 'r1' },
    })).toBe(false)

    const scopes = new HistoryScopeManager()
    const maskScope = scopes.open({ scopeId: 'mask-session-1', kind: 'mask', documentId: 'doc-1', baseRevision: 'r1' })
    const scopedRequest = { ...request, scope: { scopeId: maskScope.scopeId, sessionRevision: maskScope.sessionRevision } }
    const target = { documentId: 'doc-1', input: { assetId: 'asset-1', revision: 'r1' } }
    expect(isAiJobCurrentInScope(scopedRequest, target, scopes)).toBe(true)
    scopes.invalidate(maskScope.scopeId)
    expect(isAiJobCurrentInScope(scopedRequest, target, scopes)).toBe(false)
    scopes.close(maskScope.scopeId)
    expect(isAiJobCurrentInScope(scopedRequest, target, scopes)).toBe(false)
  })

  it('routes transactions to independent scope histories', () => {
    const manager = new HistoryScopeManager()
    const document = manager.open({ scopeId: 'document', kind: 'document', documentId: 'doc-1', baseRevision: 'r1' })
    const mask = manager.open({ scopeId: 'mask', kind: 'mask', documentId: 'doc-1', parentScopeId: 'document', targetLayerId: 'layer-1', baseRevision: 'r1' })
    const transaction = {
      id: 'mask-edit', kind: 'interaction' as const, source: 'user' as const, baseRevision: 0,
      label: 'Mask brush', forwardPatches: [], reversePatches: [], affectedLayerIds: ['layer-1'],
    }
    manager.record(mask.scopeId, transaction)
    expect(mask.history.getState().canUndo).toBe(true)
    expect(document.history.getState().canUndo).toBe(false)
    expect(mask.sessionRevision).toBe(1)
    expect(manager.isCurrent(mask.scopeId, 1)).toBe(true)
    expect(manager.undo(mask.scopeId)?.id).toBe('mask-edit')
    expect(mask.sessionRevision).toBe(2)
    expect(manager.isCurrent(mask.scopeId, 1)).toBe(false)
    expect(manager.redo(mask.scopeId)?.id).toBe('mask-edit')
    expect(mask.sessionRevision).toBe(3)
    expect(manager.invalidate(mask.scopeId)).toBe(4)
    manager.close(mask.scopeId)
    expect(manager.isCurrent(mask.scopeId, 4)).toBe(false)
    expect(() => manager.open({ scopeId: 'mask', kind: 'mask', documentId: 'doc-1', baseRevision: 'r1' })).toThrow()
  })
})
