import { describe, expect, it } from 'vitest'

import {
  HistoryScopeManager,
  assertScopedJobCurrent,
  beginScopedJob,
  createAbortError,
  isAbortError,
  isScopedJobCurrent,
} from '../../src/core/index.js'

function openMaskScope(scopes: HistoryScopeManager, scopeId = 'doc-1:layer-1:mask-editor:1') {
  return scopes.open({
    scopeId,
    kind: 'mask',
    documentId: 'doc-1',
    targetLayerId: 'layer-1',
    targetMaskId: 'mask-1',
    baseRevision: 'r0',
  })
}

describe('scoped-job', () => {
  it('keeps a job current while its scope revision is unchanged', () => {
    const scopes = new HistoryScopeManager()
    openMaskScope(scopes)
    const job = beginScopedJob(scopes, 'doc-1:layer-1:mask-editor:1', 'doc-1')

    expect(job.sessionRevision).toBe(0)
    expect(isScopedJobCurrent(scopes, job)).toBe(true)
  })

  it('rejects the job once the session revision advances (Undo/Redo or a new edit)', () => {
    const scopes = new HistoryScopeManager()
    openMaskScope(scopes)
    const job = beginScopedJob(scopes, 'doc-1:layer-1:mask-editor:1', 'doc-1')

    scopes.invalidate('doc-1:layer-1:mask-editor:1')

    expect(isScopedJobCurrent(scopes, job)).toBe(false)
    expect(() => assertScopedJobCurrent(scopes, job)).toThrowError(/stale/)
  })

  it('rejects the job after the scope is closed', () => {
    const scopes = new HistoryScopeManager()
    openMaskScope(scopes)
    const job = beginScopedJob(scopes, 'doc-1:layer-1:mask-editor:1', 'doc-1')

    scopes.close('doc-1:layer-1:mask-editor:1')

    expect(isScopedJobCurrent(scopes, job)).toBe(false)
  })

  it('rejects the job when the document changed', () => {
    const scopes = new HistoryScopeManager()
    openMaskScope(scopes)
    const job = beginScopedJob(scopes, 'doc-1:layer-1:mask-editor:1', 'doc-2')

    expect(isScopedJobCurrent(scopes, job)).toBe(false)
  })

  it('rejects the job when scope record/undo/redo advanced the revision', () => {
    const scopes = new HistoryScopeManager()
    openMaskScope(scopes)
    const job = beginScopedJob(scopes, 'doc-1:layer-1:mask-editor:1', 'doc-1')

    scopes.record('doc-1:layer-1:mask-editor:1', {
      id: 't1', kind: 'interaction', source: 'user', baseRevision: 0, label: 'brush',
      forwardPatches: [], reversePatches: [], affectedLayerIds: [],
    })

    expect(isScopedJobCurrent(scopes, job)).toBe(false)
  })

  it('asserts with an AbortError so callers can discard silently', () => {
    const scopes = new HistoryScopeManager()
    openMaskScope(scopes)
    const job = beginScopedJob(scopes, 'doc-1:layer-1:mask-editor:1', 'doc-1')
    scopes.invalidate('doc-1:layer-1:mask-editor:1')

    let thrown: unknown
    try {
      assertScopedJobCurrent(scopes, job)
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(Error)
    expect(isAbortError(thrown)).toBe(true)
    expect(isAbortError(createAbortError('x'))).toBe(true)
    expect(isAbortError(new Error('x'))).toBe(false)
  })
})
