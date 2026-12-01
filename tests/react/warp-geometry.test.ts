/**
 * WARP-02 几何求值测试。
 *
 * 这里的断言是 Canvas 预览、属性栏与 Rust 重采样三者"所见即所得"的地基：
 * - 控制点不动 ⇒ 恒等映射逐点成立（预览必须与源图一致）；
 * - 单元内双线性、跨单元连续（预览不能出现裂缝）；
 * - bounds 外返回原点（区外像素不参与变形）；
 * - 质量档位不改变几何（与 WARP-01 的冻结语义一致）。
 */

import { describe, expect, it } from 'vitest'

import {
  createLocalWarpDefinition,
  type LocalWarpDefinition,
} from '../../src/core/index.js'
import {
  bilinearWeights,
  isPointInsideWarpBounds,
  isWarpGridIdentity,
  locateWarpCell,
  warpCellCorners,
  warpGridPolylines,
  warpPoint,
  warpPoints,
} from '../../src/react/warp/warp-geometry.js'

const BOUNDS = { x: 0, y: 0, width: 100, height: 100 }

/** 按 `columns × rows` 生成行优先、源坐标均分的规则网格控制点。 */
function gridPoints(columns: number, rows: number) {
  const points = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const source = {
        x: BOUNDS.x + (column / (columns - 1)) * BOUNDS.width,
        y: BOUNDS.y + (row / (rows - 1)) * BOUNDS.height,
      }
      points.push({ id: `grid:${column}:${row}`, column, row, source })
    }
  }
  return points
}

function definition(overrides: Partial<Parameters<typeof createLocalWarpDefinition>[0]> = {}): LocalWarpDefinition {
  const columns = overrides.columns ?? 3
  const rows = overrides.rows ?? 3
  return createLocalWarpDefinition({
    sourceAssetId: 'asset-1',
    sourceRevision: 'rev-1',
    documentId: 'doc-1',
    layerId: 'layer-1',
    space: 'layer',
    bounds: BOUNDS,
    columns,
    rows,
    controlPoints: gridPoints(columns, rows),
    baseRevision: 'doc-rev-1',
    ...overrides,
  })
}

/** 把第 `index` 个控制点搬到 `position`，返回新的定义（不可变）。 */
function movePoint(base: LocalWarpDefinition, index: number, position: { x: number; y: number }): LocalWarpDefinition {
  const controlPoints = base.controlPoints.map((point, current) => (
    current === index ? { ...point, position } : point
  ))
  return { ...base, controlPoints }
}

describe('locateWarpCell', () => {
  it('maps the grid origin and the far corner into valid cells', () => {
    const def = definition()
    expect(locateWarpCell({ x: 0, y: 0 }, def)).toEqual({ column: 0, row: 0, u: 0, v: 0 })

    // 右下角属于最后一个单元，归一化坐标被 clamp 到 1。
    const corner = locateWarpCell({ x: 100, y: 100 }, def)
    expect(corner).toEqual({ column: 1, row: 1, u: 1, v: 1 })
  })

  it('splits a 3x3 grid into two cells per axis with the interior node on the seam', () => {
    const def = definition()
    // 正好落在内部节点上时，按"右侧/下侧单元"归属：第 2 个单元、归一化坐标 0。
    // 该点映射结果与归属无关（双线性在共享边上连续），归属只影响取哪四个控制点。
    expect(locateWarpCell({ x: 50, y: 50 }, def)).toEqual({ column: 1, row: 1, u: 0, v: 0 })
    expect(locateWarpCell({ x: 75, y: 25 }, def)).toEqual({ column: 1, row: 0, u: 0.5, v: 0.5 })
    // 紧贴缝左侧则归前一个单元、归一化坐标接近 1。
    const left = locateWarpCell({ x: 49.999, y: 49.999 }, def)!
    expect(left.column).toBe(0)
    expect(left.row).toBe(0)
    expect(left.u).toBeCloseTo(1, 4)
  })

  it('returns undefined outside the bounds or for a degenerate grid', () => {
    const def = definition()
    expect(locateWarpCell({ x: -1, y: 10 }, def)).toBeUndefined()
    expect(locateWarpCell({ x: 101, y: 10 }, def)).toBeUndefined()
    expect(locateWarpCell({ x: 10, y: 10 }, definition({ rows: 1 }))).toBeUndefined()
  })
})

describe('bilinearWeights', () => {
  it('sums to one everywhere inside the cell', () => {
    for (const [u, v] of [[0, 0], [0.25, 0.75], [1, 1], [0.5, 0.5]] as const) {
      const weights = bilinearWeights(u, v)
      const sum = weights.topLeft + weights.topRight + weights.bottomRight + weights.bottomLeft
      expect(sum).toBeCloseTo(1, 12)
    }
  })

  it('puts full weight on a single corner at each corner', () => {
    expect(bilinearWeights(0, 0)).toEqual({ topLeft: 1, topRight: 0, bottomRight: 0, bottomLeft: 0 })
    expect(bilinearWeights(1, 1)).toEqual({ topLeft: 0, topRight: 0, bottomRight: 1, bottomLeft: 0 })
  })
})

describe('warpPoint', () => {
  it('is the identity map when no control point moved', () => {
    const def = definition()
    expect(isWarpGridIdentity(def)).toBe(true)

    for (const point of [{ x: 0, y: 0 }, { x: 37, y: 61 }, { x: 100, y: 100 }, { x: 50, y: 12.5 }]) {
      expect(warpPoint(point, def).x).toBeCloseTo(point.x, 10)
      expect(warpPoint(point, def).y).toBeCloseTo(point.y, 10)
    }
  })

  it('moves the cell interior in proportion to the dragged control point', () => {
    // 3x3 网格的节点按行列均分：中间节点 (1,1) 在 (50,50)，索引 row*columns+column = 4。
    const base = definition()
    const def = movePoint(base, 4, { x: 60, y: 50 })

    // 节点本身跟着走。
    expect(warpPoint({ x: 50, y: 50 }, def)).toEqual({ x: 60, y: 50 })

    // 左上单元中心 (25,25) 在单元内是 (u,v)=(0.5,0.5)，四角权重各 0.25。
    // 四角位置： (0,0) (50,0) (60,50) (0,50) ⇒ 中心 = 0.25*(0+50+60+0), 0.25*(0+0+50+50)
    expect(warpPoint({ x: 25, y: 25 }, def)).toEqual({ x: 27.5, y: 25 })

    // 共享该节点的右下单元同样受影响。
    expect(warpPoint({ x: 75, y: 75 }, def).x).toBeGreaterThan(75)
  })

  it('stays continuous across the cell seam', () => {
    const base = definition()
    const def = movePoint(base, 4, { x: 62, y: 44 })

    // 竖缝 x = 50 两侧取极近的点，映射结果必须收敛到同一处（双线性分片在共享边上连续）。
    const left = warpPoint({ x: 50 - 1e-7, y: 40 }, def)
    const right = warpPoint({ x: 50 + 1e-7, y: 40 }, def)
    expect(left.x).toBeCloseTo(right.x, 5)
    expect(left.y).toBeCloseTo(right.y, 5)

    const top = warpPoint({ x: 40, y: 50 - 1e-7 }, def)
    const bottom = warpPoint({ x: 40, y: 50 + 1e-7 }, def)
    expect(top.x).toBeCloseTo(bottom.x, 5)
    expect(top.y).toBeCloseTo(bottom.y, 5)
  })

  it('leaves points outside the bounds untouched', () => {
    const def = movePoint(definition(), 4, { x: 90, y: 90 })
    expect(warpPoint({ x: -20, y: 30 }, def)).toEqual({ x: -20, y: 30 })
    expect(warpPoint({ x: 130, y: 30 }, def)).toEqual({ x: 130, y: 30 })
  })

  it('lets a control point be dragged outside the bounds', () => {
    // 当前坐标允许越出资产矩形；区外像素的取舍由边界模式决定，不是几何层的职责。
    const def = movePoint(definition(), 0, { x: -30, y: -30 })
    const warped = warpPoint({ x: 5, y: 5 }, def)
    expect(warped.x).toBeLessThan(5)
    expect(warped.y).toBeLessThan(5)
  })

  it('produces identical geometry at every quality setting', () => {
    const base = movePoint(definition(), 4, { x: 61, y: 57 })
    const probe = { x: 33, y: 66 }
    const high: LocalWarpDefinition = { ...base, previewQuality: 'high', renderQuality: 'high' }
    const low: LocalWarpDefinition = { ...base, previewQuality: 'draft', renderQuality: 'draft' }
    expect(warpPoint(probe, high)).toEqual(warpPoint(probe, low))
  })
})

describe('warpPoints / warpCellCorners / warpGridPolylines', () => {
  it('maps points in input order', () => {
    const points = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 50 }]
    expect(warpPoints(points, definition())).toEqual(points)
  })

  it('returns the four warped cell corners in tl/tr/br/bl order', () => {
    const def = definition()
    const corners = warpCellCorners(def, 0, 0)
    expect(corners).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 50 },
      { x: 0, y: 50 },
    ])
    expect(warpCellCorners(def, 2, 0)).toBeUndefined()
  })

  it('draws one polyline per grid line with per-cell subdivision', () => {
    const def = definition()
    const plain = warpGridPolylines(def)
    expect(plain.horizontal).toHaveLength(3)
    expect(plain.vertical).toHaveLength(3)
    // 每行 2 个单元 × 1 段 + 起点 = 3 个采样点。
    expect(plain.horizontal[0]).toHaveLength(3)

    const dense = warpGridPolylines(def, 4)
    expect(dense.horizontal[0]).toHaveLength(2 * 4 + 1)
  })

  it('holds the polyline on a straight line when the grid is untouched', () => {
    const def = definition()
    const { horizontal } = warpGridPolylines(def, 3)
    for (const point of horizontal[1]!) expect(point.y).toBeCloseTo(50, 10)
  })
})

describe('isPointInsideWarpBounds', () => {
  it('treats the edges as inside', () => {
    expect(isPointInsideWarpBounds({ x: 0, y: 0 }, BOUNDS)).toBe(true)
    expect(isPointInsideWarpBounds({ x: 100, y: 100 }, BOUNDS)).toBe(true)
    expect(isPointInsideWarpBounds({ x: 100.5, y: 0 }, BOUNDS)).toBe(false)
  })
})

describe('isWarpGridIdentity', () => {
  it('detects sub-pixel drags beyond the epsilon tolerance', () => {
    expect(isWarpGridIdentity(definition())).toBe(true)
    expect(isWarpGridIdentity(movePoint(definition(), 0, { x: 1e-9, y: 0 }))).toBe(true)
    expect(isWarpGridIdentity(movePoint(definition(), 0, { x: 0.5, y: 0 }))).toBe(false)
  })
})