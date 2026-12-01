import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { createSelectionRaster } from '../../src/core/selection/index.js'
import { clampMaskFeather, combineMaskSourceForPreview, createMaskSourcePayload, featherMaskCoverage, resizeMaskCoverage } from '../../src/react/mask-source.js'

/** MASK-REFINE-01：Mask 来源覆盖率/羽化/组合/补丁纯逻辑。 */

const OLD = 'data:image/png;base64,b2xk'
const NEW = 'data:image/png;base64,bmV3'
const encode = () => NEW

function fixture(withMask: boolean): ReturnType<typeof createEmptyDocument> {
  const document = createEmptyDocument({ id: 'mask-source-doc', name: 'Mask source', width: 8, height: 8, background: '#fff' })
  const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  document.assets.source = { id: 'source', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: OLD }, width: 8, height: 8 } as never
  document.layers.layer = { id: 'layer', type: 'image', name: 'Layer', parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 8, height: 8 }, transform, assetId: 'source' } as never
  document.rootLayerIds = ['layer']
  if (withMask) {
    document.assets.mask = { id: 'mask', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: OLD }, width: 8, height: 8 } as never
    ;(document.layers.layer as unknown as { mask: unknown }).mask = { id: 'mask-state', assetId: 'mask', enabled: true, inverted: false, origin: 'human' }
  }
  return document
}

function coverage(values: number[]): ReturnType<typeof createSelectionRaster> {
  return createSelectionRaster(8, 8, Uint8Array.from(values))
}

describe('mask source coverage', () => {
  it('clamps feather and resizes coverage with nearest sampling', () => {
    expect(clampMaskFeather(-1)).toBe(0)
    expect(clampMaskFeather(51)).toBe(50)
    expect(clampMaskFeather(12.4)).toBe(12)
    const resized = resizeMaskCoverage(createSelectionRaster(2, 2, Uint8Array.from([0, 255, 255, 0])), 4, 4)
    expect([...resized.coverage]).toEqual([0, 0, 255, 255, 0, 0, 255, 255, 255, 255, 0, 0, 255, 255, 0, 0])
  })

  it('feathers edges and keeps a hard center', () => {
    const values = new Array(64).fill(0); values[27] = 255; values[28] = 255; values[35] = 255; values[36] = 255
    const feathered = featherMaskCoverage(coverage(values), 2)
    expect(feathered.width).toBe(8)
    expect(feathered.coverage[27]!).toBeGreaterThan(0)
    expect(feathered.coverage[27]!).toBeLessThan(255)
    expect(feathered.coverage[0]).toBe(0)
    expect(featherMaskCoverage(coverage(values), 0).coverage).toEqual(coverage(values).coverage)
  })
})

describe('mask source combine/payload', () => {
  it('combines new/replace/add/subtract/intersect for preview without writing', () => {
    const incoming = coverage(new Array(64).fill(255))
    expect(combineMaskSourceForPreview({ source: incoming, mode: 'new', featherPx: 0 }).coverage.coverage[0]).toBe(255)
    expect(combineMaskSourceForPreview({ source: incoming, mode: 'new', featherPx: 0, existing: coverage(new Array(64).fill(0)) }).error).toContain('already')
    const existing = coverage(new Array(64).fill(0)); existing.coverage[0] = 255
    expect(combineMaskSourceForPreview({ source: incoming, mode: 'add', featherPx: 0, existing }).coverage.coverage[0]).toBe(255)
    expect(combineMaskSourceForPreview({ source: incoming, mode: 'subtract', featherPx: 0, existing }).coverage.coverage[0]).toBe(0)
    expect(combineMaskSourceForPreview({ source: incoming, mode: 'intersect', featherPx: 0, existing }).coverage.coverage[0]).toBe(255)
    expect(combineMaskSourceForPreview({ source: incoming, mode: 'intersect', featherPx: 0, existing }).coverage.coverage[1]).toBe(0)
  })

  it('creates one asset/mask patch set for new and existing masks', () => {
    const document = fixture(false)
    const created = createMaskSourcePayload({ document, layerId: 'layer', source: coverage(new Array(64).fill(255)), mode: 'new', featherPx: 0, encode })
    expect(created.error).toBeUndefined()
    expect(created.assetPatch.op).toBe('add')
    expect(created.assetPatch.path[0]).toBe('assets')
    expect(created.maskPatches.length).toBeGreaterThan(0)
    const existing = fixture(true)
    const edge = new Array(64).fill(255); edge[0] = 0
    const replaced = createMaskSourcePayload({ document: existing, layerId: 'layer', source: coverage(edge), existingMaskCoverage: coverage(new Array(64).fill(0)), mode: 'replace', featherPx: 4, encode })
    expect(replaced.error).toBeUndefined()
    expect(replaced.maskPatches.some((patch) => patch.path.join('.') === 'layers.layer.mask.assetId')).toBe(true)
    expect(replaced.feathered.coverage[0]).toBeLessThan(255)
  })
})
