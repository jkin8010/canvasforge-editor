import { describe, expect, it } from 'vitest'

import {
  DOCUMENT_SCOPE_LAYER_ID,
  MIN_MARQUEE_SOURCE_PIXELS,
  canReuseConfirmedSelectionBase,
  canReuseMarqueeDraft,
  clampSourceRect,
  coverageFromSignedDistance,
  createMarqueeDocumentRect,
  isSameMarqueeDraftTarget,
  marqueeSignedDistance,
  rasterizeMarqueeCoverage,
} from '../../src/react/selection/selection-marquee.js'
import { traceCoverageContours } from '../../src/react/selection/selection-contour.js'

/**
 * CUT-02 / SEL-DOC-01 Golden：矩形/椭圆抗锯齿覆盖率、拖拽几何、draft 目标身份与缓存复用。
 *
 * 抗锯齿规则（与 `selection-marquee.ts` 文档一致，也是**唯一实现**）：
 *   coverage = clamp(round((0.5 - sdf) * 255), 0, 255)
 * 矩形 sdf = max(|px-cx|-w/2, |py-cy|-h/2)；椭圆 sdf ≈ (sqrt((dx/rx)²+(dy/ry)²)-1)·min(rx,ry)。
 * 因此：边缘上（sdf=0）恰为 128；向内 0.5px 即 255；向外 0.5px 即 0。
 *
 * SEL-DOC-01 起选区是**文档级**（1:1 文档像素），图层框/旋转映射不再参与选区几何；
 * 文档空间取整/栅格化/Confirm 载荷由 `selection-document-space.test.ts` 覆盖。
 */

function row(raster: { width: number; coverage: Uint8Array }, y: number): number[] {
  return Array.from(raster.coverage.slice(y * raster.width, (y + 1) * raster.width))
}

const documentTarget = (overrides: Partial<{ documentId: string; layerId: string; sourceAssetId: string }> = {}) => ({
  scope: 'document' as const,
  documentId: 'doc',
  layerId: DOCUMENT_SCOPE_LAYER_ID,
  sourceAssetId: 'doc:selection',
  ...overrides,
})

describe('marquee draft target identity (SEL-DOC-01)', () => {
  it('treats the same document scope as the same target', () => {
    expect(isSameMarqueeDraftTarget(documentTarget(), documentTarget())).toBe(true)
  })

  it('differs across documents, assets or scopes', () => {
    expect(isSameMarqueeDraftTarget(documentTarget(), documentTarget({ documentId: 'doc-2' }))).toBe(false)
    expect(isSameMarqueeDraftTarget(documentTarget(), documentTarget({ sourceAssetId: 'doc:other' }))).toBe(false)
    expect(isSameMarqueeDraftTarget(documentTarget(), { ...documentTarget(), scope: 'layer' })).toBe(false)
  })

  it('reuses a document draft only while it is an unconfirmed preview of the same target', () => {
    expect(canReuseMarqueeDraft({
      previous: documentTarget(), draftStatus: 'preview', draftTarget: documentTarget(), next: documentTarget(),
    })).toBe(true)
    expect(canReuseMarqueeDraft({
      previous: documentTarget(), draftStatus: 'confirmed', draftTarget: documentTarget(), next: documentTarget(),
    })).toBe(false)
    expect(canReuseMarqueeDraft({
      previous: documentTarget({ documentId: 'doc-2' }), draftStatus: 'preview', draftTarget: documentTarget(), next: documentTarget(),
    })).toBe(false)
  })
})

describe('confirmed document selection base cache (SEL-DOC-01)', () => {
  const coverage = { width: 8, height: 8, coverage: new Uint8Array(64) }
  const cached = { layerId: DOCUMENT_SCOPE_LAYER_ID, assetId: 'doc:selection', coverage }
  const assets: Record<string, { id: string }> = { 'doc:selection': { id: 'doc:selection' } }
  const validSelection = { definition: { kind: 'raster' as const, assetId: 'doc:selection', width: 8, height: 8 } }

  it('reuses the cached document coverage while the confirmed selection is still effective', () => {
    expect(canReuseConfirmedSelectionBase({
      cached, pixelSelection: validSelection, layerId: DOCUMENT_SCOPE_LAYER_ID, assetExists: (id) => Boolean(assets[id]),
    })).toBe(true)
  })

  it('never reuses the cache after the selection was cleared or replaced', () => {
    expect(canReuseConfirmedSelectionBase({
      cached, pixelSelection: undefined, layerId: DOCUMENT_SCOPE_LAYER_ID, assetExists: () => true,
    })).toBe(false)
    expect(canReuseConfirmedSelectionBase({
      cached,
      pixelSelection: { definition: { kind: 'raster', assetId: 'other', width: 8, height: 8 } },
      layerId: DOCUMENT_SCOPE_LAYER_ID,
      assetExists: () => true,
    })).toBe(false)
  })

  it('rejects the cache when the asset is gone or the definition is not a raster', () => {
    expect(canReuseConfirmedSelectionBase({
      cached, pixelSelection: validSelection, layerId: DOCUMENT_SCOPE_LAYER_ID, assetExists: () => false,
    })).toBe(false)
    expect(canReuseConfirmedSelectionBase({
      cached,
      pixelSelection: { definition: { kind: 'vector', path: [], fillRule: 'nonzero' } },
      layerId: DOCUMENT_SCOPE_LAYER_ID,
      assetExists: () => true,
    })).toBe(false)
  })
})

describe('marquee drag geometry', () => {
  it('normalizes reverse drags so any direction yields the same rect', () => {
    const forward = createMarqueeDocumentRect({ start: { x: 10, y: 20 }, current: { x: 30, y: 60 }, shiftKey: false, altKey: false })
    const backward = createMarqueeDocumentRect({ start: { x: 30, y: 60 }, current: { x: 10, y: 20 }, shiftKey: false, altKey: false })
    expect(forward).toEqual({ x: 10, y: 20, width: 20, height: 40 })
    expect(backward).toEqual(forward)
  })

  it('constrains to a square with Shift in every drag direction', () => {
    const rightDown = createMarqueeDocumentRect({ start: { x: 10, y: 10 }, current: { x: 40, y: 20 }, shiftKey: true, altKey: false })
    expect(rightDown).toEqual({ x: 10, y: 10, width: 30, height: 30 })
    const leftUp = createMarqueeDocumentRect({ start: { x: 40, y: 20 }, current: { x: 10, y: 10 }, shiftKey: true, altKey: false })
    expect(leftUp).toEqual({ x: 10, y: -10, width: 30, height: 30 })
  })

  it('draws from the center with Alt', () => {
    expect(createMarqueeDocumentRect({ start: { x: 50, y: 50 }, current: { x: 60, y: 55 }, shiftKey: false, altKey: true }))
      .toEqual({ x: 40, y: 45, width: 20, height: 10 })
    // Alt+Shift：以起点为中心的正方形
    expect(createMarqueeDocumentRect({ start: { x: 50, y: 50 }, current: { x: 60, y: 52 }, shiftKey: true, altKey: true }))
      .toEqual({ x: 40, y: 40, width: 20, height: 20 })
  })

  it('clips out-of-bounds drags to the asset and rejects tiny ones', () => {
    expect(clampSourceRect({ x: -4, y: 6, width: 6, height: 6 }, { width: 8, height: 8 }))
      .toEqual({ x: 0, y: 6, width: 2, height: 2 })
    expect(clampSourceRect({ x: -4, y: -4, width: 3, height: 3 }, { width: 8, height: 8 })).toBeUndefined()
    expect(clampSourceRect({ x: 2, y: 2, width: 0.4, height: 5 }, { width: 8, height: 8 })).toBeUndefined()
    expect(MIN_MARQUEE_SOURCE_PIXELS).toBe(1)
  })
})

describe('marquee coverage golden values', () => {
  it('covers integer-aligned rectangles exactly (255 inside, 0 outside)', () => {
    const raster = rasterizeMarqueeCoverage('rectangle', { x: 2, y: 1, width: 3, height: 3 }, { width: 8, height: 8 })
    // y=1 行：像素中心 1.5 在矩形内（矩形 [1,4]），x 方向 [2,5)
    expect(row(raster, 1)).toEqual([0, 0, 255, 255, 255, 0, 0, 0])
    expect(row(raster, 0)).toEqual([0, 0, 0, 0, 0, 0, 0, 0])
    expect(row(raster, 4)).toEqual([0, 0, 0, 0, 0, 0, 0, 0])
  })

  it('anti-aliases half-pixel edges to exactly 128', () => {
    const raster = rasterizeMarqueeCoverage('rectangle', { x: 2.5, y: 1, width: 3, height: 2 }, { width: 8, height: 8 })
    // 左/右边缘落在像素中心上 ⇒ sdf = 0 ⇒ 128
    expect(row(raster, 1)[1]).toBe(0)
    expect(row(raster, 1)[2]).toBe(128)
    expect(row(raster, 1)[3]).toBe(255)
    expect(row(raster, 1)[4]).toBe(255)
    expect(row(raster, 1)[5]).toBe(128)
    expect(row(raster, 1)[6]).toBe(0)
  })

  it('keeps the AA ramp exactly 1px wide (anti-alias is not feather)', () => {
    expect(coverageFromSignedDistance(-1)).toBe(255)
    expect(coverageFromSignedDistance(-0.5)).toBe(255)
    expect(coverageFromSignedDistance(0)).toBe(128)
    expect(coverageFromSignedDistance(0.25)).toBe(64)
    expect(coverageFromSignedDistance(0.5)).toBe(0)
    expect(coverageFromSignedDistance(2)).toBe(0)
  })

  it('covers the ellipse interior fully and its edge at half coverage', () => {
    // 椭圆 [2,6)×[2,6)：中心 (4,4)、半径 2
    const rect = { x: 2, y: 2, width: 4, height: 4 }
    expect(marqueeSignedDistance('ellipse', rect, 4, 4)).toBeCloseTo(-2, 6)
    expect(marqueeSignedDistance('ellipse', rect, 6, 4)).toBeCloseTo(0, 6)
    expect(marqueeSignedDistance('ellipse', rect, 7, 4)).toBeCloseTo(1, 6)
    const raster = rasterizeMarqueeCoverage('ellipse', rect, { width: 8, height: 8 })
    expect(row(raster, 3)[3]).toBe(255) // 内部
    expect(row(raster, 3)[1]).toBe(0)   // 包围盒外的角落
    expect(row(raster, 1)[1]).toBe(0)
    // 像素中心 (5.5, 3.5)：nx=0.75, ny=-0.25 ⇒ q≈0.7906 ⇒ sdf≈-0.419 ⇒ coverage=234（公式 golden）
    expect(row(raster, 3)[5]).toBe(234)
    // 恰在椭圆边界上的点（x=6, y=4）sdf=0 ⇒ 覆盖率 128
    expect(coverageFromSignedDistance(marqueeSignedDistance('ellipse', rect, 6, 4))).toBe(128)
  })
})

// FIX9：布尔运算后的选区必须按真实覆盖度轮廓画虚线（不是包围盒）。
describe('traceCoverageContours（覆盖度轮廓追踪）', () => {
  it('矩形覆盖度得到一条闭合轮廓，包围盒与像素边界一致', () => {
    const raster = rasterizeMarqueeCoverage('rectangle', { x: 2, y: 2, width: 4, height: 4 }, { width: 8, height: 8 })
    const loops = traceCoverageContours(raster)
    expect(loops).toHaveLength(1)
    const xs = loops[0]!.map(([x]) => x)
    const ys = loops[0]!.map(([, y]) => y)
    expect([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]).toEqual([2, 2, 6, 6])
  })

  it('空覆盖度没有轮廓', () => {
    const raster = rasterizeMarqueeCoverage('rectangle', { x: 0, y: 0, width: 0, height: 0 }, { width: 4, height: 4 })
    expect(traceCoverageContours(raster)).toHaveLength(0)
  })

  it('L 形（差集结果）轮廓不是简单矩形', () => {
    const full = rasterizeMarqueeCoverage('rectangle', { x: 0, y: 0, width: 8, height: 8 }, { width: 8, height: 8 })
    const hole = rasterizeMarqueeCoverage('rectangle', { x: 0, y: 0, width: 4, height: 4 }, { width: 8, height: 8 })
    const lShape = { width: 8, height: 8, coverage: new Uint8Array(full.coverage.map((value, index) => (hole.coverage[index]! > 128 ? 0 : value))) }
    const loops = traceCoverageContours(lShape)
    expect(loops.length).toBeGreaterThan(0)
    const points = loops[0]!
    expect(points.length).toBeGreaterThan(4)
  })
})
