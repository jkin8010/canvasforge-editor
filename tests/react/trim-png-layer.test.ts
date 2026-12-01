import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { applyDocumentPatches } from '../../src/core/document/apply-document-patches.js'
import { createTrimLayerPatches, type TrimPngLayerInput } from '../../src/react/layers/trim-png-layer.js'

/** E5-PNGTRIM-01：Trim 坐标映射 / 补丁。 */

const DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function fixture(input?: { scaleX?: number; scaleY?: number; flipX?: boolean; flipY?: boolean; rotation?: number; skewX?: number; skewY?: number; mask?: boolean; type?: 'image' | 'shape' }): ReturnType<typeof createEmptyDocument> {
  const document = createEmptyDocument({ id: 'trim-doc', name: 'Trim', width: 500, height: 400, background: '#ffffff' })
  const transform = {
    x: 30, y: 40, scaleX: input?.scaleX ?? 1, scaleY: input?.scaleY ?? 1, rotation: input?.rotation ?? 0, skewX: input?.skewX ?? 0, skewY: input?.skewY ?? 0,
    flipX: input?.flipX ?? false, flipY: input?.flipY ?? false, pivot: { x: 0.5, y: 0.5 },
  }
  const base = {
    id: 'layer', type: 'image', name: 'Layer', parentId: null, visible: true, locked: false, opacity: 1,
    blendMode: 'source-over', size: { width: 200, height: 100 }, transform, assetId: 'asset',
  } as Record<string, unknown>
  document.assets.asset = {
    id: 'asset', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: DATA_URL }, width: 100, height: 50,
  }
  document.layers.layer = input?.mask
    ? { ...base, mask: { id: 'm', assetId: 'mask', inverted: false, enabled: true } } as never
    : input?.type === 'shape'
      ? { ...base, type: 'shape', shape: 'rectangle', fill: { kind: 'solid', color: '#ff0000' } } as never
      : base as never
  document.rootLayerIds = ['layer']
  document.layers.other = {
    id: 'other', type: 'shape', name: 'Other', parentId: null, visible: true, locked: false, opacity: 1,
    blendMode: 'source-over', size: { width: 20, height: 10 }, transform: { ...transform, x: 5, y: 6 },
    shape: 'rectangle', fill: { kind: 'solid', color: '#000000' },
  } as never
  document.rootLayerIds = ['layer', 'other']
  return document
}

const trim: TrimPngLayerInput = {
  bounds: { x: 20, y: 10, width: 60, height: 40 },
  original: { width: 100, height: 50 },
  empty: false,
  asset: { dataUrl: DATA_URL, width: 60, height: 40, mimeType: 'image/png' },
}

describe('createTrimLayerPatches', () => {
  it('maps bounds via layer/asset ratio and keeps other properties', () => {
    const document = fixture()
    const result = createTrimLayerPatches(document, 'layer', trim, 'trimmed')
    expect(result.applied).toBe(true)
    if (!result.applied) return
    expect(result.bounds).toEqual(trim.bounds)
    const applied = applyDocumentPatches(document, result.patches as never)
    const layer = applied.layers.layer!
    expect(layer.size).toEqual({ width: 120, height: 80 })
    expect(layer.transform.x).toBe(30 + 20 * 2)
    expect(layer.transform.y).toBe(40 + 10 * 2)
    expect((layer as unknown as { assetId: string }).assetId).toBe('trimmed')
    expect(layer.opacity).toBe(1)
    expect(layer.transform.scaleX).toBe(1)
    expect(applied.assets.trimmed).toMatchObject({ width: 60, height: 40, source: { kind: 'data', data: DATA_URL } })
    // 原资产保留。
    expect(applied.assets.asset).toEqual(document.assets.asset)
    // 其它图层不变。
    expect(applied.layers.other).toEqual(document.layers.other)
  })

  it('respects scale and flip direction', () => {
    const scaled = fixture({ scaleX: 2, scaleY: 0.5 })
    const scaledResult = createTrimLayerPatches(scaled, 'layer', trim, 't1')
    expect(scaledResult.applied).toBe(true)
    if (!scaledResult.applied) return
    const applied = applyDocumentPatches(scaled, scaledResult.patches as never)
    expect(applied.layers.layer!.transform.x).toBe(30 + 20 * 2 * 2)
    expect(applied.layers.layer!.transform.y).toBe(40 + 10 * 2 * 0.5)

    const flipped = fixture({ flipX: true, flipY: true })
    const flipResult = createTrimLayerPatches(flipped, 'layer', trim, 't2')
    expect(flipResult.applied).toBe(true)
    if (!flipResult.applied) return
    const flippedApplied = applyDocumentPatches(flipped, flipResult.patches as never)
    expect(flippedApplied.layers.layer!.transform.x).toBe(30 - 40)
    expect(flippedApplied.layers.layer!.transform.y).toBe(40 - 20)
    expect(flippedApplied.layers.layer!.transform.flipX).toBe(true)
  })

  it('maps bounds through rotation for rotated layers', () => {
    const rotated = fixture({ rotation: 90 })
    const result = createTrimLayerPatches(rotated, 'layer', trim, 't-rot')
    expect(result.applied).toBe(true)
    if (!result.applied) return
    const applied = applyDocumentPatches(rotated, result.patches as never)
    // 局部偏移 (20*2, 10*2) = (40,20)；R(90°) ⇒ (-20,40)。
    expect(applied.layers.layer!.transform.x).toBeCloseTo(30 - 20, 6)
    expect(applied.layers.layer!.transform.y).toBeCloseTo(40 + 40, 6)
    expect(applied.layers.layer!.transform.rotation).toBe(90)
    expect(applied.layers.layer!.size).toEqual({ width: 120, height: 80 })
  })

  it('rejects masked/non-image/empty/in-place/missing assets', () => {
    expect(createTrimLayerPatches(fixture({ mask: true }), 'layer', trim, 'x')).toMatchObject({ applied: false, reason: 'masked' })
    expect(createTrimLayerPatches(fixture({ type: 'shape' }), 'layer', trim, 'x')).toMatchObject({ applied: false, reason: 'unsupported' })
    expect(createTrimLayerPatches(fixture(), 'missing', trim, 'x')).toMatchObject({ applied: false, reason: 'unsupported' })
    expect(createTrimLayerPatches(fixture(), 'layer', { ...trim, empty: true }, 'x')).toMatchObject({ applied: false, reason: 'empty' })
    expect(createTrimLayerPatches(fixture(), 'layer', {
      ...trim, bounds: { x: 0, y: 0, width: 100, height: 50 },
    }, 'x')).toMatchObject({ applied: false, reason: 'in-place' })
    expect(createTrimLayerPatches(fixture(), 'layer', {
      ...trim, bounds: { x: 80, y: 0, width: 60, height: 40 },
    }, 'x')).toMatchObject({ applied: false, reason: 'invalid-bounds' })
  })
})
