import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { applyDocumentPatches } from '../../src/core/document/apply-document-patches.js'
import { createPngMetadataPatches } from '../../src/react/image-metadata-edit.js'

/** E5-METADATA-04：PNG 元数据写回补丁。 */

const OLD = 'data:image/png;base64,b2xk'
const NEW = 'data:image/png;base64,bmV3'

function fixture(input?: { mask?: boolean; mime?: string; missing?: boolean }): ReturnType<typeof createEmptyDocument> {
  const document = createEmptyDocument({ id: 'meta-doc', name: 'Meta', width: 500, height: 400, background: '#ffffff' })
  const transform = { x: 10, y: 20, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  document.layers.layer = {
    id: 'layer', type: 'image', name: 'Layer', parentId: null, visible: true, locked: false, opacity: 1,
    blendMode: 'source-over', size: { width: 100, height: 50 }, transform, assetId: 'asset',
    ...(input?.mask ? { mask: { id: 'm', assetId: 'mask', inverted: false, enabled: true } } : {}),
  } as never
  document.layers.other = {
    id: 'other', type: 'shape', name: 'Other', parentId: null, visible: true, locked: false, opacity: 1,
    blendMode: 'source-over', size: { width: 20, height: 10 }, transform: { ...transform, x: 5, y: 6 },
    shape: 'rectangle', fill: { kind: 'solid', color: '#000000' },
  } as never
  document.rootLayerIds = ['layer', 'other']
  if (!input?.missing) {
    document.assets.asset = {
      id: 'asset', kind: 'image', mimeType: input?.mime ?? 'image/png', source: { kind: 'data', data: OLD },
      width: 100, height: 50,
    }
    document.assets.mask = { id: 'mask', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: OLD }, width: 100, height: 50 }
  }
  return document
}

describe('createPngMetadataPatches', () => {
  it('replaces exactly one asset source and keeps references/properties', () => {
    const document = fixture({ mask: true })
    const result = createPngMetadataPatches(document, 'layer', NEW)
    expect(result.applied).toBe(true)
    if (!result.applied) return
    expect(result.patches).toHaveLength(1)
    expect(result.patches[0]).toMatchObject({ op: 'replace', path: ['assets', 'asset', 'source'], value: { kind: 'data', data: NEW } })
    const applied = applyDocumentPatches(document, result.patches as never)
    expect(applied.assets.asset!.source).toEqual({ kind: 'data', data: NEW })
    expect(applied.assets.asset!.width).toBe(100)
    expect(applied.assets.asset!.height).toBe(50)
    expect((applied.layers.layer as unknown as { assetId: string }).assetId).toBe('asset')
    expect((applied.layers.layer as unknown as { mask: unknown }).mask).toEqual((document.layers.layer as unknown as { mask: unknown }).mask)
    expect(applied.layers.other).toEqual(document.layers.other)
    expect(applied.assets.mask).toEqual(document.assets.mask)
  })

  it('rejects non-image, missing asset, non-PNG and unchanged sources', () => {
    expect(createPngMetadataPatches(fixture(), 'other', NEW)).toMatchObject({ applied: false, reason: 'unsupported' })
    expect(createPngMetadataPatches(fixture(), 'missing', NEW)).toMatchObject({ applied: false, reason: 'unsupported' })
    expect(createPngMetadataPatches(fixture({ missing: true }), 'layer', NEW)).toMatchObject({ applied: false, reason: 'missing-asset' })
    expect(createPngMetadataPatches(fixture({ mime: 'image/jpeg' }), 'layer', NEW)).toMatchObject({ applied: false, reason: 'not-png' })
    expect(createPngMetadataPatches(fixture(), 'layer', 'data:image/jpeg;base64,eA==')).toMatchObject({ applied: false, reason: 'invalid-data-url' })
    expect(createPngMetadataPatches(fixture(), 'layer', OLD)).toMatchObject({ applied: false, reason: 'unchanged' })
  })
})
