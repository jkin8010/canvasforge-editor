import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import type { SelectionDefinition, SelectionRaster } from '../../src/core/selection/index.js'
import { cropSelectionRaster, resolveFillSelectionSnapshot, resolveFillSelectionSnapshotFromCoverage, selectionRasterBounds } from '../../src/react/fill/fill-selection.js'

/** FILL-COMPOSITE：活动选区（raster/composite）→ 填充快照的物化。 */

const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function raster(width: number, height: number, fill: number): SelectionRaster {
  return { width, height, coverage: new Uint8Array(width * height).fill(fill) }
}

function fixture() {
  const document = createEmptyDocument({ id: 'fill-selection-doc', name: 'Fill Selection', width: 4, height: 2, background: '#ffffff' })
  const asset = (id: string, width: number, height: number) => ({
    id,
    kind: 'image' as const,
    mimeType: 'image/png',
    source: { kind: 'data' as const, data: PNG_DATA_URL },
    width,
    height,
  })
  document.assets.left = asset('left', 4, 2)
  document.assets.right = asset('right', 2, 2)
  return document
}

describe('resolveFillSelectionSnapshot', () => {
  it('computes the coverage bbox and crops the snapshot mask to it', async () => {
    const document = fixture()
    const definition: SelectionDefinition = { kind: 'raster', assetId: 'left', width: 4, height: 2 }
    const result = await resolveFillSelectionSnapshot({ definition, document }, {
      decodeAsset: async () => ({ width: 4, height: 2, coverage: new Uint8Array([0, 255, 255, 0, 0, 255, 0, 0]) }),
      encodeRaster: () => PNG_DATA_URL,
    })
    expect(result.failure).toBeUndefined()
    expect(result.snapshot).toMatchObject({ width: 2, height: 2, bounds: { x: 1, y: 0, width: 2, height: 2 } })
  })

  it('materializes a composite selection (and rescales mismatched leaves) into a canvas-sized snapshot', async () => {
    const document = fixture()
    const definition: SelectionDefinition = {
      kind: 'composite',
      operation: 'add',
      left: { kind: 'raster', assetId: 'left', width: 4, height: 2 },
      right: { kind: 'raster', assetId: 'right', width: 2, height: 2 },
    }
    const rightRaster: SelectionRaster = {
      width: 2, height: 2,
      coverage: new Uint8Array([0, 255, 0, 255]),
    }
    const rasters: Record<string, SelectionRaster> = {
      left: raster(4, 2, 128),
      right: rightRaster,
    }
    const encoded: SelectionRaster[] = []
    const result = await resolveFillSelectionSnapshot({ definition, document }, {
      decodeAsset: async (asset) => rasters[asset.id],
      encodeRaster: (rasterValue) => {
        encoded.push(rasterValue)
        return PNG_DATA_URL
      },
    })
    expect(result.failure).toBeUndefined()
    expect(result.snapshot?.width).toBe(4)
    expect(result.snapshot?.height).toBe(2)
    expect(result.snapshot?.bounds).toEqual({ x: 0, y: 0, width: 4, height: 2 })
    expect(result.snapshot?.dataUrl).toBe(PNG_DATA_URL)
    expect(encoded).toHaveLength(1)
    expect(encoded[0]!.width).toBe(4)
    // add 语义 = max：右半（缩放后 255）与左侧 128 合并。
    expect(encoded[0]!.coverage[0]).toBe(128)
    expect(encoded[0]!.coverage[3]).toBe(255)
  })

  it('computes non-rectangular bounds, crops masks, and rejects empty coverage', async () => {
    const lShape: SelectionRaster = { width: 5, height: 4, coverage: new Uint8Array(20) }
    lShape.coverage[0] = 255; lShape.coverage[1] = 255; lShape.coverage[5] = 255
    expect(selectionRasterBounds(lShape)).toEqual({ x: 0, y: 0, width: 2, height: 2 })
    const cropped = cropSelectionRaster(lShape, { x: 1, y: 0, width: 1, height: 2 })
    expect(cropped).toEqual({ width: 1, height: 2, coverage: new Uint8Array([255, 0]) })
    const document = fixture()
    const result = await resolveFillSelectionSnapshotFromCoverage(
      { width: 4, height: 2, coverage: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0]) },
      document,
    )
    expect(result.failure).toBe('empty-selection')
    expect(selectionRasterBounds({ width: 4, height: 2, coverage: new Uint8Array(8) })).toBeUndefined()
  })

  it('reports unsupported-vector and missing-asset instead of silently filling the whole canvas', async () => {
    const document = fixture()
    const vector = await resolveFillSelectionSnapshot({
      definition: { kind: 'vector', path: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], fillRule: 'nonzero' },
      document,
    })
    expect(vector.failure).toBe('unsupported-vector')
    const missing = await resolveFillSelectionSnapshot({
      definition: { kind: 'raster', assetId: 'nope', width: 4, height: 2 },
      document,
    })
    expect(missing.failure).toBe('missing-asset')
  })
})
