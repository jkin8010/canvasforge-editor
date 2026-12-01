import { describe, expect, it } from 'vitest'

import { isSelectionRefineSessionCurrent, type SelectionRefineSession } from '../../src/react/selection/selection-refine-session.js'

const session: SelectionRefineSession = {
  token: 3,
  documentId: 'doc',
  layerId: 'layer',
  sourceAssetId: 'source',
  selectionAssetId: 'selection',
  sourceRevision: 'rev-1',
  baseCoverage: { width: 1, height: 1, coverage: new Uint8Array([128]) },
}

describe('selection refine session identity', () => {
  it('accepts only the same token/document/layer/source revision', () => {
    expect(isSelectionRefineSessionCurrent(session, { token: 3, documentId: 'doc', layerId: 'layer', sourceAssetId: 'source', sourceRevision: 'rev-1' })).toBe(true)
    expect(isSelectionRefineSessionCurrent(session, { token: 4, documentId: 'doc', layerId: 'layer', sourceAssetId: 'source', sourceRevision: 'rev-1' })).toBe(false)
    expect(isSelectionRefineSessionCurrent(session, { token: 3, documentId: 'other', layerId: 'layer', sourceAssetId: 'source', sourceRevision: 'rev-1' })).toBe(false)
    expect(isSelectionRefineSessionCurrent(session, { token: 3, documentId: 'doc', layerId: 'other', sourceAssetId: 'source', sourceRevision: 'rev-1' })).toBe(false)
    expect(isSelectionRefineSessionCurrent(session, { token: 3, documentId: 'doc', layerId: 'layer', sourceAssetId: 'other', sourceRevision: 'rev-1' })).toBe(false)
    expect(isSelectionRefineSessionCurrent(session, { token: 3, documentId: 'doc', layerId: 'layer', sourceAssetId: 'source', sourceRevision: 'rev-2' })).toBe(false)
  })
})
