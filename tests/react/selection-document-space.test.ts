import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { createSelectionRaster } from '../../src/core/selection/index.js'
import { coveragePixelBounds, coveragePixelCentroid } from '../../src/react/selection/selection-overlay-geometry.js'
import {
  resampleLayerCoverageToDocumentSpace,
  clampDocumentPixelRect,
  createDocumentSelectionConfirmPayload,
  createDocumentSelectionSpace,
  documentRectToDocumentPixelRect,
  documentSelectionAssetId,
  documentSelectionCoverageForRect,
  rasterizeDocumentSelectionCoverage,
  roundDocumentPixel,
} from '../../src/react/selection/selection-document-space.js'

/**
 * SEL-DOC-01：**文档级**选区空间（1:1 文档像素）。
 *
 * 与旧 CUT-02 的差别（本文件正是钉住这些）：
 * - 覆盖度栅格 = 文档宽×高，与任何图层/资产无关；
 * - 取整口径 `sign(x) · round(|x|)`（与冻结契约一致）；
 * - 越界裁剪到**文档边界**（不再是图层资产边界）。
 */

function document64(): ReturnType<typeof createEmptyDocument> {
  return createEmptyDocument({ id: 'doc', name: 'Doc', width: 64, height: 48, background: '#ffffff' })
}

function row(raster: { width: number; coverage: Uint8Array }, y: number): number[] {
  return Array.from(raster.coverage.slice(y * raster.width, (y + 1) * raster.width))
}

describe('document selection space (SEL-DOC-01)', () => {
  it('is 1:1 with the document canvas and rejects invalid sizes', () => {
    expect(createDocumentSelectionSpace(document64())).toEqual({ width: 64, height: 48 })
    expect(() => createDocumentSelectionSpace({ canvas: { width: 0, height: 10 } })).toThrow(RangeError)
    expect(() => createDocumentSelectionSpace({ canvas: { width: 10.5, height: 10 } })).toThrow(RangeError)
  })

  it('rounds with the contract rule sign(x)·round(|x|)', () => {
    expect(roundDocumentPixel(2.4)).toBe(2)
    expect(roundDocumentPixel(2.5)).toBe(3)
    expect(roundDocumentPixel(-2.5)).toBe(-3)
    expect(roundDocumentPixel(-0.5)).toBe(-1)
    expect(roundDocumentPixel(0)).toBe(0)
  })

  it('converts document rects to document pixel rects', () => {
    expect(documentRectToDocumentPixelRect({ x: 2, y: 3, width: 5, height: 4 }))
      .toEqual({ x: 2, y: 3, width: 5, height: 4 })
    // 半像素边界：0.5 → 1、3.5 → 4 ⇒ 覆盖像素 [1,4)
    expect(documentRectToDocumentPixelRect({ x: 0.5, y: 0.5, width: 3, height: 3 }))
      .toEqual({ x: 1, y: 1, width: 3, height: 3 })
    // 反向拖出的矩形（宽度/高度为负）⇒ 归一化
    expect(documentRectToDocumentPixelRect({ x: 6, y: 6, width: -4, height: -2 }))
      .toEqual({ x: 2, y: 4, width: 4, height: 2 })
  })

  it('clips to the document bounds and rejects degenerate rects', () => {
    const space = { width: 64, height: 48 }
    expect(clampDocumentPixelRect({ x: -4, y: 40, width: 10, height: 20 }, space))
      .toEqual({ x: 0, y: 40, width: 6, height: 8 })
    expect(clampDocumentPixelRect({ x: -10, y: -10, width: 5, height: 5 }, space)).toBeUndefined()
    expect(clampDocumentPixelRect({ x: 70, y: 60, width: 5, height: 5 }, space)).toBeUndefined()
    expect(clampDocumentPixelRect({ x: 10, y: 10, width: 0.4, height: 5 }, space)).toBeUndefined()
  })

  it('rasterizes AA coverage in document pixels (golden values)', () => {
    const space = { width: 64, height: 48 }
    const raster = rasterizeDocumentSelectionCoverage('rectangle', { x: 2, y: 1, width: 3, height: 3 }, space)!
    expect(raster.width).toBe(64)
    expect(raster.height).toBe(48)
    expect(row(raster, 1).slice(0, 6)).toEqual([0, 0, 255, 255, 255, 0])
    // 半像素边缘 ⇒ 128（AA 单位 = 文档像素）
    const half = rasterizeDocumentSelectionCoverage('rectangle', { x: 2.5, y: 1, width: 3, height: 2 }, space)!
    expect(row(half, 1).slice(1, 7)).toEqual([0, 128, 255, 255, 128, 0])
  })

  it('maps a drag rect to document coverage and rejects tiny/degenerate drags', () => {
    const document = document64()
    const result = documentSelectionCoverageForRect(document, 'rectangle', { x: 2.5, y: 1, width: 3, height: 3 })
    expect(result?.pixelRect).toEqual({ x: 3, y: 1, width: 3, height: 3 })
    expect(result?.coverage.width).toBe(64)
    expect(result?.coverage.height).toBe(48)
    expect(documentSelectionCoverageForRect(document, 'rectangle', { x: 2, y: 2, width: 0.4, height: 0.4 })).toBeUndefined()
    // 越界拖拽 ⇒ 裁剪到文档边界（不再是图层/资产边界）
    const clipped = documentSelectionCoverageForRect(document, 'rectangle', { x: 60, y: 40, width: 20, height: 20 })
    expect(clipped?.pixelRect).toEqual({ x: 60, y: 40, width: 4, height: 8 })
  })
})

describe('document selection confirm payload (SEL-DOC-01)', () => {
  const coverage = { width: 64, height: 48, coverage: new Uint8Array(64 * 48) }
  const document = document64()

  it('writes a document-level asset under <documentId>:selection', () => {
    const payload = createDocumentSelectionConfirmPayload({
      document, coverage, dataUrl: 'data:image/png;base64,AAAA', assetExists: false,
    })
    expect(payload.assetId).toBe(documentSelectionAssetId('doc'))
    expect(payload.assetId).toBe('doc:selection')
    expect(payload.asset).toEqual({
      id: 'doc:selection',
      kind: 'image',
      mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,AAAA' },
      width: 64,
      height: 48,
    })
    // 文档级选区**不写** sourceLayerId
    expect(payload.definition).toEqual({ kind: 'raster', assetId: 'doc:selection', width: 64, height: 48 })
  })

  it('uses add for a new asset and replace for an existing one (single patch each)', () => {
    const fresh = createDocumentSelectionConfirmPayload({ document, coverage, dataUrl: 'data:x', assetExists: false })
    expect(fresh.patch.op).toBe('add')
    expect(fresh.patch.path).toEqual(['assets', 'doc:selection'])
    const existing = createDocumentSelectionConfirmPayload({ document, coverage, dataUrl: 'data:x', assetExists: true })
    expect(existing.patch.op).toBe('replace')
    expect(existing.patch.path).toEqual(['assets', 'doc:selection'])
  })
})

describe('source coverage → document space resampling (Phase A restored)', () => {
  /** 图层框 (8,6) 16×12、资产 16×12（scale 1）⇒ 覆盖文档 (8,6)-(24,18)。 */
  function documentWithLayer(scale = 1) {
    const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 64, height: 48, background: '#ffffff' })
    document.assets.source = {
      id: 'source', kind: 'image', mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 16, height: 12,
    }
    document.layers.layer = {
      id: 'layer', name: 'Layer', type: 'image', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 16, height: 12 },
      transform: { x: 8, y: 6, scaleX: scale, scaleY: scale, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
      assetId: 'source',
    }
    document.rootLayerIds = ['layer']
    return document
  }

  it('keeps the source bbox and centroid (only translated into document space)', () => {
    const document = documentWithLayer()
    const source = createSelectionRaster(16, 12)
    // 源选区：[2,1,4,3]（16×12 像素空间）
    for (let y = 1; y < 4; y += 1) for (let x = 2; x < 6; x += 1) source.coverage[y * 16 + x] = 255
    const resampled = resampleLayerCoverageToDocumentSpace({ document, layerId: 'layer', assetId: 'source', coverage: source })!
    // bbox 平移 (8,6)：源 (2,1,4,3) → 文档 (10,7,4,3)
    expect(coveragePixelBounds(resampled)).toEqual({ x: 10, y: 7, width: 4, height: 3 })
    const sourceCentroid = coveragePixelCentroid(source)!
    const docCentroid = coveragePixelCentroid(resampled)!
    expect(docCentroid.x).toBeCloseTo(sourceCentroid.x + 8, 1)
    expect(docCentroid.y).toBeCloseTo(sourceCentroid.y + 6, 1)
  })

  it('scales with the layer box and clips outside the layer to zero', () => {
    const document = documentWithLayer(2)
    const source = createSelectionRaster(16, 12)
    for (let y = 1; y < 4; y += 1) for (let x = 2; x < 6; x += 1) source.coverage[y * 16 + x] = 255
    const resampled = resampleLayerCoverageToDocumentSpace({ document, layerId: 'layer', assetId: 'source', coverage: source })!
    const bounds = resampled.coverage.reduce<{ minX: number; minY: number; maxX: number; maxY: number }>((acc, value, index) => {
      if (value === 0) return acc
      const x = index % resampled.width
      const y = Math.floor(index / resampled.width)
      return { minX: Math.min(acc.minX, x), minY: Math.min(acc.minY, y), maxX: Math.max(acc.maxX, x), maxY: Math.max(acc.maxY, y) }
    }, { minX: resampled.width, minY: resampled.height, maxX: -1, maxY: -1 })
    // scale 2：源 (2,1,4,3) → 文档 (12,8,8,6)
    expect(bounds).toEqual({ minX: 12, minY: 8, maxX: 19, maxY: 13 })
    // 文档里图层框之外的像素必须为 0（选区不会扩到整张画布）
    expect(resampled.coverage[0]).toBe(0)
    expect(resampled.coverage[resampled.width * 40 + 40]).toBe(0)
  })

  it('rejects rotated layers through the frozen contract', () => {
    const document = documentWithLayer()
    document.layers.layer!.transform.rotation = 15
    expect(() => resampleLayerCoverageToDocumentSpace({
      document, layerId: 'layer', assetId: 'source', coverage: createSelectionRaster(16, 12),
    })).toThrow(/rotation/i)
  })
})
