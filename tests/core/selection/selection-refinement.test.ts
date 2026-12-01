import { describe, expect, it } from 'vitest'

import {
  DEFAULT_SELECTION_REFINEMENT,
  SELECTION_REFINEMENT_MAX_RADIUS_PX,
  applySelectionRefinement,
  contractSelectionCoverage,
  createSelectionRaster,
  expandSelectionCoverage,
  featherSelectionCoverage,
  normalizeSelectionRefinement,
  selectionCoverageToDebugRows,
  type SelectionRaster,
} from '../../../src/core/selection/index.js'

/**
 * CUT-01A 契约：Anti-alias ≠ Feather；Expand/Contract 是**源像素单位**形态学；
 * 参数必须从工具原始结果**重算**、不得对上次预览累计。
 *
 * golden 用 ASCII 表达：`+`=255、`.`=0、两位十六进制=中间值。
 */
function raster(width: number, height: number, coverage?: number[]): SelectionRaster {
  return createSelectionRaster(width, height, coverage)
}

function centerPixel(width: number, height: number): SelectionRaster {
  const coverage = new Array<number>(width * height).fill(0)
  coverage[Math.floor(height / 2) * width + Math.floor(width / 2)] = 255
  return createSelectionRaster(width, height, coverage)
}

describe('selection refinement: morphology in source pixels', () => {
  it('expand radius 0 is the identity', () => {
    const base = centerPixel(3, 3)
    expect(expandSelectionCoverage(base, 0)).toEqual(base)
    expect(contractSelectionCoverage(base, 0)).toEqual(base)
  })

  it('expand radius 1 grows a single pixel into the 4-neighbour disc', () => {
    const expanded = expandSelectionCoverage(centerPixel(5, 5), 1)
    expect(selectionCoverageToDebugRows(expanded)).toEqual([
      '.....',
      '..+..',
      '.+++.',
      '..+..',
      '.....',
    ])
  })

  it('expand radius 2 uses a euclidean disc (not a square)', () => {
    const expanded = expandSelectionCoverage(centerPixel(5, 5), 2)
    expect(selectionCoverageToDebugRows(expanded)).toEqual([
      '..+..',
      '.+++.',
      '+++++',
      '.+++.',
      '..+..',
    ])
  })

  it('contract radius 1 erodes the border (outside the raster counts as coverage 0)', () => {
    const solid = raster(5, 5, new Array<number>(25).fill(255))
    expect(selectionCoverageToDebugRows(contractSelectionCoverage(solid, 1))).toEqual([
      '.....',
      '.+++.',
      '.+++.',
      '.+++.',
      '.....',
    ])
  })

  it('rounds fractional radii and clamps oversized ones', () => {
    const base = centerPixel(7, 7)
    expect(expandSelectionCoverage(base, 1.6)).toEqual(expandSelectionCoverage(base, 2))
    expect(expandSelectionCoverage(base, -1)).toEqual(expandSelectionCoverage(base, 1))
    // 超大半径被 clamp 到 MAX；在 3x3 单点上等价于全选。
    const clamped = expandSelectionCoverage(centerPixel(3, 3), 10_000)
    expect(selectionCoverageToDebugRows(clamped)).toEqual(['+++', '+++', '+++'])
    expect(normalizeSelectionRefinement({ expandPx: 10_000 }).expandPx).toBe(SELECTION_REFINEMENT_MAX_RADIUS_PX)
  })
})

describe('selection refinement: feather is not anti-alias', () => {
  it('feather radius 0 is the identity', () => {
    const base = raster(3, 1, [0, 128, 255])
    expect(featherSelectionCoverage(base, 0)).toEqual(base)
  })

  it('does not fade uniform regions (edge clamp keeps 0 and 255 solid)', () => {
    const solid = raster(5, 3, new Array<number>(15).fill(255))
    expect([...featherSelectionCoverage(solid, 2).coverage]).toEqual(new Array<number>(15).fill(255))
    const empty = raster(5, 3)
    expect([...featherSelectionCoverage(empty, 2).coverage]).toEqual(new Array<number>(15).fill(0))
  })

  it('feather radius 1 produces the deterministic 3-tap golden', () => {
    const edge = raster(4, 1, [255, 255, 0, 0])
    expect([...featherSelectionCoverage(edge, 1).coverage]).toEqual([255, 170, 85, 0])
  })

  it('treats negative feather radius as 0 and clamps the max radius', () => {
    const edge = raster(4, 1, [255, 255, 0, 0])
    expect(featherSelectionCoverage(edge, -4)).toEqual(edge)
    expect(normalizeSelectionRefinement({ featherPx: -4 }).featherPx).toBe(0)
    expect(normalizeSelectionRefinement({ featherPx: 1_000 }).featherPx).toBe(SELECTION_REFINEMENT_MAX_RADIUS_PX)
  })
})

describe('selection refinement: recompute from the tool result, never accumulate', () => {
  it('normalizes parameters and defaults to a no-op', () => {
    expect(normalizeSelectionRefinement({})).toEqual(DEFAULT_SELECTION_REFINEMENT)
    expect(normalizeSelectionRefinement({ expandPx: 1.6, featherPx: -3 })).toEqual({ expandPx: 2, featherPx: 0 })
    expect(normalizeSelectionRefinement({ expandPx: Number.NaN, featherPx: Number.POSITIVE_INFINITY }).expandPx).toBe(0)
  })

  it('runs morphology before feather (frozen order)', () => {
    const base = centerPixel(7, 7)
    const params = { expandPx: 1, featherPx: 1 }
    const composed = applySelectionRefinement(base, params)
    const expected = featherSelectionCoverage(expandSelectionCoverage(base, 1), 1)
    const reversed = expandSelectionCoverage(featherSelectionCoverage(base, 1), 1)
    expect([...composed.coverage]).toEqual([...expected.coverage])
    expect([...composed.coverage]).not.toEqual([...reversed.coverage])
  })

  it('is idempotent when the same parameters are re-applied to the SAME base', () => {
    const base = centerPixel(9, 9)
    const params = { expandPx: 1, featherPx: 1 }
    const first = applySelectionRefinement(base, params)
    const second = applySelectionRefinement(base, params)
    expect([...second.coverage]).toEqual([...first.coverage])
  })

  it('would double-expand if the caller accumulated on the previous preview (why base is required)', () => {
    const base = centerPixel(9, 9)
    const once = applySelectionRefinement(base, { expandPx: 1, featherPx: 0 })
    const accumulated = applySelectionRefinement(once, { expandPx: 1, featherPx: 0 })
    // 累计会变成半径 2；这正是契约禁止的用法。
    expect([...accumulated.coverage]).toEqual([...applySelectionRefinement(base, { expandPx: 2, featherPx: 0 }).coverage])
    expect([...accumulated.coverage]).not.toEqual([...once.coverage])
  })

  it('never mutates the tool result raster', () => {
    const base = centerPixel(5, 5)
    const snapshot = Uint8Array.from(base.coverage)
    applySelectionRefinement(base, { expandPx: 2, featherPx: 2 })
    expect([...base.coverage]).toEqual([...snapshot])
  })
})
