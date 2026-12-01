import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { createSelectionRaster } from '../../src/core/selection/index.js'
import {
  bakeSelectionAlphaIntoLayer,
  createSelectionToMaskOutputPayload,
  SELECTION_TO_MASK_OUTPUTS,
  type BakedLayerAlpha,
} from '../../src/react/selection/selection-mask-output.js'

function documentWithMask() {
  const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 16, height: 8, background: '#ffffff' })
  document.assets.source = {
    id: 'source', kind: 'image', mimeType: 'image/png',
    source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 4,
  }
  document.assets.mask = {
    id: 'mask', kind: 'image', mimeType: 'image/png',
    source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 4,
  }
  document.layers.layer = {
    id: 'layer', name: 'Layer', type: 'image', parentId: null, visible: true, locked: false,
    opacity: 1, blendMode: 'source-over', size: { width: 8, height: 4 },
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
    assetId: 'source',
    mask: { id: 'm1', assetId: 'mask', inverted: false, linked: true, enabled: true, origin: 'human' },
  }
  document.rootLayerIds = ['layer']
  return document
}

function raster(width: number, height: number): ReturnType<typeof createSelectionRaster> {
  const output = createSelectionRaster(width, height)
  output.coverage.fill(255)
  return output
}

const encode = (coverage: { width: number; height: number; coverage: Uint8Array }): string =>
  `data:${coverage.width}x${coverage.height}:${Array.from(coverage.coverage).join(',')}`

const baked: BakedLayerAlpha = { dataUrl: 'data:image/png;base64,AA==', width: 8, height: 4 }

describe('Selection → Mask output strategies', () => {
  it('exposes the five output strategies', () => {
    expect(SELECTION_TO_MASK_OUTPUTS).toEqual(['current-layer', 'new-layer-mask', 'new-layer-alpha', 'new-document', 'selection'])
  })

  it('keeps current-layer behavior and returns one patch set', () => {
    const document = documentWithMask()
    const payload = createSelectionToMaskOutputPayload({
      document, layerId: 'layer', selection: raster(8, 4), existingMaskCoverage: raster(8, 4), mode: 'replace', output: 'current-layer', encode,
    })
    expect(payload.error).toBeUndefined()
    expect(payload.patches.length).toBeGreaterThan(0)
    expect(payload.patches.some((patch) => patch.path[0] === 'layers' && patch.path[1] === 'layer' && patch.path[2] === 'mask')).toBe(true)
  })

  it('new-layer-mask duplicates the layer and leaves the original untouched', () => {
    const document = documentWithMask()
    const payload = createSelectionToMaskOutputPayload({
      document, layerId: 'layer', selection: raster(8, 4), mode: 'replace', output: 'new-layer-mask', encode,
    })
    expect(payload.error).toBeUndefined()
    expect(payload.layerId).toBeTruthy()
    expect(payload.layerId).not.toBe('layer')
    // original layer must not receive any add/remove/replace patch
    expect(payload.patches.some((patch) => patch.path[0] === 'layers' && patch.path[1] === 'layer')).toBe(false)
    // clone gets a mask patch and a mask asset
    expect(payload.patches.some((patch) => patch.path[0] === 'layers' && patch.path[1] === payload.layerId && patch.path[2] === 'mask')).toBe(true)
    expect(payload.patches.some((patch) => patch.path[0] === 'assets' && patch.path[1] === `${payload.layerId}:mask-selection`)).toBe(true)
  })

  it('new-layer-alpha uses the baked alpha asset and removes the cloned mask by default', () => {
    const document = documentWithMask()
    const payload = createSelectionToMaskOutputPayload({
      document, layerId: 'layer', selection: raster(8, 4), mode: 'replace', output: 'new-layer-alpha', encode,
      bakedAlpha: baked,
    })
    expect(payload.error).toBeUndefined()
    expect(payload.bakedAssetId).toBeTruthy()
    expect(payload.patches.some((patch) => patch.path[0] === 'assets' && patch.path[1] === payload.bakedAssetId)).toBe(true)
    const clonedAdd = payload.patches.find((patch) => patch.op === 'add' && patch.path[0] === 'layers' && patch.path[1] === payload.layerId)
    expect(clonedAdd && 'value' in clonedAdd ? (clonedAdd.value as { mask?: unknown }).mask : undefined).toBeUndefined()
  })

  it('new-layer-alpha is explicit pending without baked input', () => {
    const document = documentWithMask()
    const payload = createSelectionToMaskOutputPayload({
      document, layerId: 'layer', selection: raster(8, 4), mode: 'replace', output: 'new-layer-alpha', encode,
    })
    expect(payload.pending).toBe(true)
    expect(payload.patches).toHaveLength(0)
  })

  it('new-document returns a document and no main-history patches', () => {
    const document = documentWithMask()
    const payload = createSelectionToMaskOutputPayload({
      document, layerId: 'layer', selection: raster(8, 4), mode: 'replace', output: 'new-document', encode,
      bakedAlpha: baked,
    })
    expect(payload.error).toBeUndefined()
    expect(payload.newDocument?.canvas).toMatchObject({ width: 8, height: 4 })
    expect(payload.patches).toHaveLength(0)
  })

  it('selection delegates to mask-to-selection without patches', () => {
    const document = documentWithMask()
    const payload = createSelectionToMaskOutputPayload({
      document, layerId: 'layer', selection: raster(8, 4), mode: 'replace', output: 'selection', encode,
    })
    expect(payload.delegate).toBe('mask-to-selection')
    expect(payload.patches).toHaveLength(0)
  })

  it('bakes coverage into alpha without changing RGB', () => {
    const layer = { width: 2, height: 1, data: new Uint8ClampedArray([10, 20, 30, 200, 40, 50, 60, 100]) }
    const coverage = { width: 2, height: 1, coverage: new Uint8Array([255, 128]) }
    expect([...bakeSelectionAlphaIntoLayer({ layer, coverage }).data]).toEqual([10, 20, 30, 200, 40, 50, 60, 50])
  })
})
