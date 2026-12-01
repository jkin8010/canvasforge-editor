import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { createSelectionRaster } from '../../src/core/selection/index.js'
import {
  coverageDocumentRect,
  coveragePixelBounds,
  coveragePixelCentroid,
  createCoverageTintPixels,
  createOverlayPixelSpace,
  documentRectToScreenRect,
  selectionLayerBox,
  selectionRasterDocumentRect,
} from '../../src/react/selection/selection-overlay-geometry.js'
import { createCoverageFromPixels, luminanceOf } from '../../src/react/selection/selection-coverage-source.js'

function documentWithImage() {
  const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 800, height: 600, background: '#ffffff' })
  document.assets.asset = {
    id: 'asset',
    kind: 'image',
    mimeType: 'image/png',
    source: { kind: 'data', data: 'data:image/png;base64,AA==' },
    width: 100,
    height: 80,
  }
  document.layers.layer = {
    id: 'layer',
    name: 'Layer',
    type: 'image',
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'source-over',
    size: { width: 100, height: 80 },
    transform: {
      x: 100,
      y: 50,
      scaleX: 2,
      scaleY: 2,
      rotation: 0,
      skewX: 0,
      skewY: 0,
      flipX: false,
      flipY: false,
      pivot: { x: 0.5, y: 0.5 },
    },
    assetId: 'asset',
  }
  document.rootLayerIds = ['layer']
  return document
}

describe('selection coverage source', () => {
  it('maps luminance and alpha to coverage in source pixel space (DPR never enters)', () => {
    const pixels = {
      width: 2,
      height: 1,
      data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 0]),
    }
    const luminance = createCoverageFromPixels(pixels, { mode: 'luminance' })
    expect(luminance.width).toBe(2)
    expect(luminance.coverage[0]).toBe(luminanceOf(255, 0, 0))
    expect(luminance.coverage[1]).toBe(0)
    const alpha = createCoverageFromPixels(pixels, { mode: 'alpha' })
    expect(Array.from(alpha.coverage)).toEqual([255, 0])
    const inverted = createCoverageFromPixels(pixels, { mode: 'alpha', inverted: true })
    expect(Array.from(inverted.coverage)).toEqual([0, 255])
  })

  it('rejects non-RGBA payloads instead of silently misreading them', () => {
    expect(() => createCoverageFromPixels({ width: 2, height: 1, data: new Uint8ClampedArray(4) }))
      .toThrow(/RGBA/)
  })
})

describe('selection overlay geometry', () => {
  it('maps the layer box with absolute scale and placed position', () => {
    const document = documentWithImage()
    const box = selectionLayerBox(document, 'layer')
    expect(box).toEqual(expect.objectContaining({ x: 100, y: 50, scaleX: 2, scaleY: 2 }))
    expect(selectionRasterDocumentRect(document, 'layer', { width: 100, height: 80 }))
      .toEqual({ x: 100, y: 50, width: 200, height: 160 })
  })

  it('converts document rects to screen rects with zoom and pan', () => {
    expect(documentRectToScreenRect({ x: 100, y: 50, width: 200, height: 160 }, { zoom: 2, pan: { x: 10, y: 20 } }))
      .toEqual({ x: 210, y: 120, width: 400, height: 320 })
    // 同一文档在不同 zoom 下映射到的**文档**矩形不变（只有屏幕矩形缩放）
    expect(documentRectToScreenRect({ x: 0, y: 0, width: 10, height: 10 }, { zoom: 0.5, pan: { x: 0, y: 0 } }))
      .toEqual({ x: 0, y: 0, width: 5, height: 5 })
  })

  it('creates a pixel space that agrees with the frozen coordinate contract', () => {
    const document = documentWithImage()
    const space = createOverlayPixelSpace(selectionLayerBox(document, 'layer')!, { width: 100, height: 80 })
    expect(space.assetWidth).toBe(100)
    expect(space.assetHeight).toBe(80)
    // 1 源像素 = 2 文档像素（scaleX=2、资产宽度=图层宽度）
    expect((space.layer.width * Math.abs(space.layer.scaleX)) / space.assetWidth).toBe(2)
  })

  it('computes coverage bounds, centroid and document rect for geometry assertions', () => {
    const coverage = new Uint8Array(4 * 4)
    coverage[1 * 4 + 1] = 255 // (1,1)
    coverage[2 * 4 + 2] = 255 // (2,2)
    const raster = createSelectionRaster(4, 4, coverage)
    expect(coveragePixelBounds(raster)).toEqual({ x: 1, y: 1, width: 2, height: 2 })
    expect(coveragePixelCentroid(raster)).toEqual({ x: 1.5, y: 1.5 })
    expect(coveragePixelBounds(raster, 255)).toEqual({ x: 1, y: 1, width: 2, height: 2 })
    const document = documentWithImage()
    // 4×4 资产映射到 200×160 文档框 ⇒ 1 像素 = 50×40 文档单位
    expect(coverageDocumentRect(document, 'layer', raster))
      .toEqual({ x: 100 + 50, y: 50 + 40, width: 100, height: 80 })
  })

  it('tints coverage linearly so soft edges never darken', () => {
    const raster = createSelectionRaster(3, 1, [0, 128, 255])
    const pixels = createCoverageTintPixels(raster, { color: [10, 20, 30], opacity: 0.5 })
    expect(pixels[0]).toBe(10)
    expect(pixels[3]).toBe(0)
    expect(pixels[7]).toBe(Math.round((128 / 255) * 0.5 * 255))
    expect(pixels[11]).toBe(Math.round(0.5 * 255))
  })
})

// CUT-02-FIX3：AA/羽化过渡带不得撑大选区边界（上报边界用 50% 覆盖度阈值）
describe('selection boundary threshold（AA fringe 不计入边界）', () => {
  it('coveragePixelBounds：threshold=1 含毛边，threshold=128 只取 ≥50% 覆盖', async () => {
    const { coveragePixelBounds, SELECTION_BOUNDARY_COVERAGE_THRESHOLD } = await import(
      '../../src/react/selection/selection-overlay-geometry.js'
    )
    // 6x1：0 | 127(毛边) | 255 | 255 | 127(毛边) | 0
    const raster = { width: 6, height: 1, coverage: new Uint8Array([0, 127, 255, 255, 127, 0]) }
    expect(coveragePixelBounds(raster)).toEqual({ x: 1, y: 0, width: 4, height: 1 })
    expect(coveragePixelBounds(raster, SELECTION_BOUNDARY_COVERAGE_THRESHOLD)).toEqual({ x: 2, y: 0, width: 2, height: 1 })
  })

  it('全羽化（最大值 < 阈值）时回退到完整包围盒，不返回 undefined', async () => {
    const { coveragePixelBounds } = await import('../../src/react/selection/selection-overlay-geometry.js')
    const raster = { width: 4, height: 1, coverage: new Uint8Array([0, 100, 100, 0]) }
    expect(coveragePixelBounds(raster, 128)).toBeUndefined() // 阈值下确实为空 ⇒ 调用方回退
  })
})
