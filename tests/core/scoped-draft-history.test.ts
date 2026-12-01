import { describe, expect, it } from 'vitest'

import { HistoryScopeManager, ScopedDraftHistory } from '../../src/core/index.js'

describe('ScopedDraftHistory', () => {
  it('keeps immutable draft values in the child scope and invalidates prior tokens on edit/undo/redo', () => {
    const scopes = new HistoryScopeManager()
    const scope = scopes.open({ scopeId: 'mask-session', kind: 'mask', documentId: 'doc-1', baseRevision: 'r1' })
    const draft = new ScopedDraftHistory(scopes, scope.scopeId, { feather: 0, contrast: 0 })
    const initialToken = { scopeId: scope.scopeId, sessionRevision: scope.sessionRevision }

    draft.update({ feather: 12, contrast: 0 }, 'Feather mask')
    expect(draft.value).toEqual({ feather: 12, contrast: 0 })
    expect(draft.canUndo).toBe(true)
    expect(scopes.isCurrent(initialToken.scopeId, initialToken.sessionRevision)).toBe(false)
    expect(scope.history.getState().canUndo).toBe(true)

    draft.undo()
    expect(draft.value).toEqual({ feather: 0, contrast: 0 })
    expect(draft.canRedo).toBe(true)

    draft.redo()
    expect(draft.value).toEqual({ feather: 12, contrast: 0 })
    expect(draft.canRedo).toBe(false)
  })

  it('does not add history when a value is unchanged', () => {
    const scopes = new HistoryScopeManager()
    const scope = scopes.open({ scopeId: 'mask-session', kind: 'mask', documentId: 'doc-1', baseRevision: 'r1' })
    const draft = new ScopedDraftHistory(scopes, scope.scopeId, { feather: 0 }, (left, right) => left.feather === right.feather)

    draft.update({ feather: 0 })

    expect(draft.canUndo).toBe(false)
    expect(scope.sessionRevision).toBe(0)
  })
})
