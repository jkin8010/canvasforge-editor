import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { canRetryEdgeDecontaminate, createDecontaminateEdgeResultPatches } from '../../src/react/plugins/builtin/edge-decontaminate.js'

function document() {
  const doc = createEmptyDocument({ id: 'edge-decontaminate', name: 'Edge', width: 4, height: 4, background: '#fff' })
  doc.assets.source = { id: 'source', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 4, height: 4 }
  doc.assets.mask = { id: 'mask', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 4, height: 4 }
  doc.layers.layer = { id: 'layer', type: 'image', name: 'Layer', parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 4, height: 4 }, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0, y: 0 } }, assetId: 'source', mask: { id: 'm', assetId: 'mask', inverted: false, enabled: true } } as never
  doc.rootLayerIds = ['layer']
  return doc
}

describe('edge decontaminate step', () => {
  it('writes only the source asset and layer assetId, never the mask', () => {
    const doc = document()
    const beforeMask = JSON.stringify(doc.layers.layer)
    const patches = createDecontaminateEdgeResultPatches(doc, 'layer', 'decontaminated', {
      id: 'decontaminated', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,BB==' }, width: 4, height: 4,
    })
    expect(patches.map((patch) => patch.path)).toEqual([['assets', 'decontaminated'], ['layers', 'layer', 'assetId']])
    expect(patches.some((patch) => patch.path.join('.').includes('mask'))).toBe(false)
    expect(beforeMask).toContain('"assetId":"mask"')
  })

  it('only allows retry after the first mask commit when target/capability remain current', () => {
    const base = { maskSaved: true, busy: false, sessionAlive: true, targetMatches: true, capability: true }
    expect(canRetryEdgeDecontaminate(base)).toBe(true)
    expect(canRetryEdgeDecontaminate({ ...base, maskSaved: false })).toBe(false)
    expect(canRetryEdgeDecontaminate({ ...base, busy: true })).toBe(false)
    expect(canRetryEdgeDecontaminate({ ...base, sessionAlive: false })).toBe(false)
    expect(canRetryEdgeDecontaminate({ ...base, targetMatches: false })).toBe(false)
    expect(canRetryEdgeDecontaminate({ ...base, capability: false })).toBe(false)
  })
})
