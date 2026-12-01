import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import {
  LASSO_RDP_EPSILON,
  LASSO_SUPERSAMPLE,
  LASSO_SMOOTHING_MAX_DISTANCE,
  MAX_LASSO_POINTS,
  MIN_LASSO_DOCUMENT_DISTANCE,
  appendFreehandPoint,
  appendPolygonPoint,
  canCloseLasso,
  documentPointsToAssetPixels,
  finishFreehandLasso,
  isNearLassoStart,
  pointInPolygonEvenOdd,
  rasterizeLassoInAssetSpace,
  rasterizeLassoInDocumentSpace,
  rasterizeLassoPolygon,
  simplifyPolyline,
} from '../../src/react/selection/selection-lasso.js'

/**
 * CUT-03 Golden：套索几何（even-odd + 4×4 超采样）、采样阈值、RDP 简化、点数上限、双作用域物化。
 */

function row(raster: { width: number; coverage: Uint8Array }, y: number): number[] {
  return Array.from(raster.coverage.slice(y * raster.width, (y + 1) * raster.width))
}

function bbox(raster: { width: number; height: number; coverage: Uint8Array }): { x: number; y: number; width: number; height: number } | undefined {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  raster.coverage.forEach((value, index) => {
    if (value === 0) return
    const x = index % raster.width
    const y = Math.floor(index / raster.width)
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  })
  if (maxX < minX) return undefined
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
}

describe('lasso sampling (freehand)', () => {
  it('samples only when the raw pointer moved at least one document pixel', () => {
    expect(MIN_LASSO_DOCUMENT_DISTANCE).toBe(1)
    const start = [{ x: 0, y: 0 }]
    // 0.9 文档像素 < 阈值 ⇒ 不采样
    expect(appendFreehandPoint(start, { x: 0.9, y: 0 })).toBe(start)
    // 1 文档像素 ⇒ 采样，且取中点平滑（0.5）
    expect(appendFreehandPoint(start, { x: 2, y: 0 })).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }])
  })

  it('smooths small movements with the midpoint rule so samples stay on the pointer track', () => {
    let points: readonly { x: number; y: number }[] = [{ x: 0, y: 0 }]
    points = appendFreehandPoint(points, { x: 2, y: 0 })
    points = appendFreehandPoint(points, { x: 2, y: 2 })
    // 位移 < 3 文档像素 ⇒ 中点平滑：(1,0) 然后 (1.5,1)
    expect(points).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1.5, y: 1 }])
  })

  it('keeps raw points for fast movements so merged events never lose a corner', () => {
    const points = appendFreehandPoint([{ x: 0, y: 0 }], { x: 100, y: 0 })
    expect(points).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }])
    expect(LASSO_SMOOTHING_MAX_DISTANCE).toBe(3)
  })

  it('keeps the exact release point so the path ends where the pointer did', () => {
    const points = [{ x: 0, y: 0 }, { x: 1, y: 0 }]
    expect(finishFreehandLasso(points, { x: 4, y: 3 })).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 4, y: 3 }])
    // 松手点与最后一个采样点重合时不重复追加
    expect(finishFreehandLasso(points, { x: 1, y: 0 })).toBe(points)
  })

  it('rejects closing a path with fewer than three points', () => {
    expect(canCloseLasso([])).toBe(false)
    expect(canCloseLasso([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toBe(false)
    expect(canCloseLasso([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }])).toBe(true)
  })

  it('detects a click near the start point with a document tolerance', () => {
    const points = [{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 20 }]
    expect(isNearLassoStart(points, { x: 10.5, y: 10.5 }, 1)).toBe(true)
    expect(isNearLassoStart(points, { x: 12, y: 10 }, 1)).toBe(false)
  })
})

describe('RDP simplification (frozen epsilon 0.25)', () => {
  it('drops collinear points and keeps the endpoints', () => {
    expect(LASSO_RDP_EPSILON).toBe(0.25)
    const simplified = simplifyPolyline([{ x: 0, y: 0 }, { x: 1, y: 0.1 }, { x: 2, y: 0 }, { x: 3, y: 0.05 }, { x: 4, y: 0 }])
    expect(simplified).toEqual([{ x: 0, y: 0 }, { x: 4, y: 0 }])
  })

  it('keeps corners that exceed epsilon and drops those inside it', () => {
    expect(simplifyPolyline([{ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 4, y: 0 }]))
      .toEqual([{ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 4, y: 0 }])
    // 0.3 > 0.25 ⇒ 保留；0.2 < 0.25 ⇒ 删除（epsilon 边界）
    expect(simplifyPolyline([{ x: 0, y: 0 }, { x: 2, y: 0.3 }, { x: 4, y: 0 }])).toHaveLength(3)
    expect(simplifyPolyline([{ x: 0, y: 0 }, { x: 2, y: 0.2 }, { x: 4, y: 0 }])).toHaveLength(2)
  })
})

describe('point cap (frozen MAX_LASSO_POINTS) and simplification', () => {
  it('simplifies instead of dropping points when the cap is hit, keeping first/last', () => {
    expect(MAX_LASSO_POINTS).toBe(4096)
    const collinear = Array.from({ length: MAX_LASSO_POINTS }, (_, index) => ({ x: index, y: 0 }))
    const appended = appendPolygonPoint(collinear, { x: MAX_LASSO_POINTS, y: 0 })
    expect(appended.length).toBeLessThan(MAX_LASSO_POINTS)
    expect(appended[0]).toEqual({ x: 0, y: 0 })
    expect(appended[appended.length - 1]).toEqual({ x: MAX_LASSO_POINTS, y: 0 })
  })

  it('does not append beyond the cap when simplification cannot reduce the path', () => {
    // 锯齿路径：每个点都偏离基线 > epsilon ⇒ RDP 保留全部点 ⇒ 达到上限后拒绝追加。
    const zigzag = Array.from({ length: MAX_LASSO_POINTS }, (_, index) => ({ x: index, y: index % 2 === 0 ? 0 : 2 }))
    const appended = appendPolygonPoint(zigzag, { x: MAX_LASSO_POINTS, y: 0 })
    expect(appended.length).toBe(MAX_LASSO_POINTS)
    expect(appended).toBe(zigzag)
    expect(appended[0]).toEqual(zigzag[0])
    expect(appended[appended.length - 1]).toEqual(zigzag[zigzag.length - 1])
  })
})

describe('even-odd fill (frozen) + 4×4 supersampled AA', () => {
  it('fills a simple polygon and leaves the exterior empty', () => {
    const raster = rasterizeLassoPolygon({
      points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }],
      width: 8,
      height: 8,
    })
    expect(row(raster, 0)).toEqual([255, 255, 255, 255, 0, 0, 0, 0])
    expect(row(raster, 3)).toEqual([255, 255, 255, 255, 0, 0, 0, 0])
    expect(row(raster, 4)).toEqual([0, 0, 0, 0, 0, 0, 0, 0])
  })

  it('uses even-odd so the overlap of two crossing rectangles is empty (even crossings)', () => {
    // 单条自交路径：先描 [0,4]² 再描 [2,6]²（两个矩形交叉）。
    // 重叠区 [2,4]² 被覆盖**两次** ⇒ even-odd 为 0；只在其中一个矩形内的像素为 255。
    const points = [
      { x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 },
      { x: 2, y: 2 }, { x: 6, y: 2 }, { x: 6, y: 6 }, { x: 2, y: 6 },
    ]
    const raster = rasterizeLassoPolygon({ points, width: 8, height: 8 })
    // 仅矩形 1 内 ⇒ 覆盖 1 次
    expect(raster.coverage[1 * 8 + 1]).toBe(255)
    // 仅矩形 2 内 ⇒ 覆盖 1 次
    expect(raster.coverage[5 * 8 + 5]).toBe(255)
    // 重叠区中心（像素中心 (3.5,3.5) 在重叠区内部）⇒ 覆盖 2 次 ⇒ 0
    expect(raster.coverage[3 * 8 + 3]).toBe(0)
    // 两个矩形外 ⇒ 0
    expect(raster.coverage[7 * 8 + 0]).toBe(0)
  })

  it('freezes the 4×4 AA value: a 0.5 aligned edge is exactly 128', () => {
    expect(LASSO_SUPERSAMPLE).toBe(4)
    const raster = rasterizeLassoPolygon({
      points: [{ x: 0.5, y: 0 }, { x: 3.5, y: 0 }, { x: 3.5, y: 4 }, { x: 0.5, y: 4 }],
      width: 8,
      height: 8,
    })
    // 左边界 0.5：像素 0 的 4 个子像素里恰好 2 个在内部 ⇒ round(255*2/16)=32？
    // 注意：0.5 处是 4×4 中的 2 列 ⇒ 8/16 ⇒ 128（每行 2/4 列）。
    expect(row(raster, 1).slice(0, 5)).toEqual([128, 255, 255, 128, 0])
    // 对角/内部像素全部 255
    expect(raster.coverage[2 * 8 + 2]).toBe(255)
  })

  it('point-in-polygon is even-odd for a bow-tie self-intersection', () => {
    // 蝴蝶结：(0,0)-(4,4)-(4,0)-(0,4)；中心 (2,2) 恰在边上，取两侧点验证奇偶性。
    const bowtie = [{ x: 0, y: 0 }, { x: 4, y: 4 }, { x: 4, y: 0 }, { x: 0, y: 4 }]
    expect(pointInPolygonEvenOdd({ x: 1, y: 2 }, bowtie)).toBe(true)   // 交叉 1 次 ⇒ 内部
    expect(pointInPolygonEvenOdd({ x: 2, y: 3.5 }, bowtie)).toBe(false) // 交叉 2 次 ⇒ 外部
  })
})

describe('dual-space materialization (content document / mask asset)', () => {
  function documentWithLayer() {
    const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 64, height: 48, background: '#ffffff' })
    document.assets.source = {
      id: 'source', kind: 'image', mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 10, height: 20,
    }
    document.assets.mask = {
      id: 'mask', kind: 'image', mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 10, height: 20,
    }
    document.layers.layer = {
      id: 'layer', name: 'Layer', type: 'image', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 20, height: 40 },
      transform: { x: 10, y: 10, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
      assetId: 'source',
      mask: { id: 'm1', assetId: 'mask', inverted: false, linked: true, enabled: true, origin: 'human' },
    }
    document.rootLayerIds = ['layer']
    return document
  }

  it('materializes in document space 1:1 with the document pixels', () => {
    const document = documentWithLayer()
    const points = [{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 30 }, { x: 10, y: 30 }]
    const raster = rasterizeLassoInDocumentSpace(document, points)
    expect(raster.width).toBe(64)
    expect(raster.height).toBe(48)
    expect(bbox(raster)).toEqual({ x: 10, y: 10, width: 10, height: 20 })
  })

  it('maps document points into the mask asset pixel space (layer box 20×40 → asset 10×20)', () => {
    const document = documentWithLayer()
    const points = [{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 30 }, { x: 10, y: 30 }]
    expect(documentPointsToAssetPixels({ document, layerId: 'layer', assetId: 'mask', points }))
      .toEqual([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 10 }, { x: 0, y: 10 }])
    const raster = rasterizeLassoInAssetSpace({ document, layerId: 'layer', assetId: 'mask', points })!
    expect(raster.width).toBe(10)
    expect(raster.height).toBe(20)
    expect(bbox(raster)).toEqual({ x: 0, y: 0, width: 5, height: 10 })
  })

  it('rejects rotated layers through the frozen contract (mask scope)', () => {
    const document = documentWithLayer()
    document.layers.layer!.transform.rotation = 15
    expect(() => documentPointsToAssetPixels({
      document, layerId: 'layer', assetId: 'mask',
      points: [{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 30 }],
    })).toThrow(/rotation/i)
  })
})
