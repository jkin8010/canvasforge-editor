import { describe, expect, it } from 'vitest'

import {
  computeLocalWarpAffectedArea,
  computeLocalWarpTargetBounds,
  createLocalWarpControlPointIndex,
  createLocalWarpDefinition,
  createLocalWarpGrid,
  createLocalWarpGridFromDefinition,
  createLocalWarpIndexLayout,
  findLocalWarpControlPoint,
  findLocalWarpControlPointAt,
  isLocalWarpPointAffected,
  isLocalWarpPointInRect,
  isLocalWarpRectAffected,
  listLocalWarpCellCorners,
  localWarpCellCoordinate,
  localWarpCellCorners,
  localWarpNodeIndex,
  unionRect,
  type CreateLocalWarpDefinitionInput,
  type LocalWarpControlPointInput,
  type LocalWarpRect,
} from '../../../src/core/warp/index.js'

/**
 * WARP-01 契约：规则网格拓扑、索引布局与控制点查找。
 *
 * 网格 bounds = (100, 80, 400, 300)，3 列 2 行 → 节点间距 (200, 300)。
 */
const BOUNDS: LocalWarpRect = { x: 100, y: 80, width: 400, height: 300 }

function gridPoints(
  columns: number,
  rows: number,
  bounds: LocalWarpRect = BOUNDS,
  position?: (column: number, row: number) => { x: number; y: number },
): LocalWarpControlPointInput[] {
  const points: LocalWarpControlPointInput[] = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const source = {
        x: bounds.x + (bounds.width * column) / (columns - 1),
        y: bounds.y + (bounds.height * row) / (rows - 1),
      }
      points.push({
        id: `p-${column}-${row}`,
        column,
        row,
        source,
        ...(position ? { position: position(column, row) } : {}),
      })
    }
  }
  return points
}

function definitionInput(overrides: Partial<CreateLocalWarpDefinitionInput> = {}): CreateLocalWarpDefinitionInput {
  return {
    sourceAssetId: 'asset-9',
    sourceRevision: 'rev-3',
    documentId: 'doc-a',
    layerId: 'layer-1',
    space: 'layer',
    bounds: BOUNDS,
    columns: 3,
    rows: 2,
    controlPoints: gridPoints(3, 2),
    baseRevision: 'doc-rev-7',
    ...overrides,
  }
}

describe('local warp grid topology', () => {
  it('generates columns × rows nodes in row-major order', () => {
    const grid = createLocalWarpGrid(BOUNDS, 3, 2)
    expect(grid).toBeDefined()
    expect(grid!.columns).toBe(3)
    expect(grid!.rows).toBe(2)
    expect(grid!.columnSegments).toBe(2)
    expect(grid!.rowSegments).toBe(1)
    expect(grid!.cellWidth).toBe(200)
    expect(grid!.cellHeight).toBe(300)
    expect(grid!.nodes).toHaveLength(6)
    expect(grid!.nodes.map((node) => node.id)).toEqual([
      'grid:0:0', 'grid:1:0', 'grid:2:0',
      'grid:0:1', 'grid:1:1', 'grid:2:1',
    ])
    expect(grid!.nodes.map((node) => [node.column, node.row])).toEqual([
      [0, 0], [1, 0], [2, 0],
      [0, 1], [1, 1], [2, 1],
    ])
  })

  it('places node sources on the exact grid rectangle edges', () => {
    const grid = createLocalWarpGrid(BOUNDS, 3, 2)!
    expect(grid.nodes.map((node) => node.source.x)).toEqual([100, 300, 500, 100, 300, 500])
    // 最后一行精确等于下边界（不出现 379.99999999 的浮点漂移）。
    expect(grid.nodes.map((node) => node.source.y)).toEqual([80, 80, 80, 380, 380, 380])
  })

  it('keeps the grid device independent: identical for any quality or viewport', () => {
    const a = createLocalWarpGrid(BOUNDS, 5, 4)
    const b = createLocalWarpGrid({ ...BOUNDS }, 5, 4)
    expect(a).toEqual(b)
  })

  it('rejects degenerate topology (fewer than 2 columns or rows)', () => {
    expect(createLocalWarpGrid(BOUNDS, 1, 2)).toBeUndefined()
    expect(createLocalWarpGrid(BOUNDS, 3, 1)).toBeUndefined()
    expect(createLocalWarpGrid(BOUNDS, 2.5, 2)).toBeUndefined()
    expect(createLocalWarpGrid({ x: 0, y: 0, width: 0, height: 10 }, 3, 2)).toBeUndefined()
  })

  it('derives topology from a definition and keeps the declared space', () => {
    const layer = createLocalWarpGridFromDefinition(createLocalWarpDefinition(definitionInput()))
    expect(layer!.space).toBe('layer')
    const documentSelection = createLocalWarpGridFromDefinition(createLocalWarpDefinition(definitionInput({
      space: 'document-selection',
      bounds: { x: 0, y: 0, width: 960, height: 640 },
      controlPoints: gridPoints(3, 2, { x: 0, y: 0, width: 960, height: 640 }),
      selectionRevision: 'selection-rev-1',
      maskAssetId: 'mask-1',
    })))
    expect(documentSelection!.space).toBe('document-selection')
    expect(documentSelection!.bounds).toEqual({ x: 0, y: 0, width: 960, height: 640 })
    expect(documentSelection!.cellWidth).toBe(480)
  })

  it('maps grid indices to row-major linear indices and back', () => {
    expect(localWarpNodeIndex(3, 2, 0, 0)).toBe(0)
    expect(localWarpNodeIndex(3, 2, 2, 0)).toBe(2)
    expect(localWarpNodeIndex(3, 2, 0, 1)).toBe(3)
    expect(localWarpNodeIndex(3, 2, 2, 1)).toBe(5)
    expect(localWarpNodeIndex(3, 2, 3, 0)).toBeUndefined()
    expect(localWarpNodeIndex(3, 2, 0, -1)).toBeUndefined()
    expect(localWarpNodeIndex(3, 2, 1.5, 0)).toBeUndefined()
    expect(localWarpCellCoordinate(3, 2, 4)).toEqual({ column: 1, row: 1 })
    expect(localWarpCellCoordinate(3, 2, 6)).toBeUndefined()
  })

  it('exposes a frozen index layout for the processor', () => {
    expect(createLocalWarpIndexLayout(3, 2)).toEqual({
      columns: 3,
      rows: 2,
      columnSegments: 2,
      rowSegments: 1,
      vertexCount: 6,
      cellCount: 2,
      vertexRange: { offset: 0, length: 6 },
    })
    expect(createLocalWarpIndexLayout(1, 1)).toBeUndefined()
  })

  it('returns bilinear cell corners clockwise from the top-left', () => {
    expect(localWarpCellCorners(3, 2, 0, 0)).toEqual({
      cellIndex: 0,
      column: 0,
      row: 0,
      topLeft: 0,
      topRight: 1,
      bottomRight: 4,
      bottomLeft: 3,
    })
    expect(localWarpCellCorners(3, 2, 1, 0)).toEqual({
      cellIndex: 1,
      column: 1,
      row: 0,
      topLeft: 1,
      topRight: 2,
      bottomRight: 5,
      bottomLeft: 4,
    })
    expect(localWarpCellCorners(3, 2, 2, 0)).toBeUndefined()
    const cells = listLocalWarpCellCorners(3, 3)
    expect(cells).toHaveLength(4)
    expect(cells.map((cell) => cell.cellIndex)).toEqual([0, 1, 2, 3])
    expect(cells[3]).toMatchObject({ column: 1, row: 1, topLeft: 4, topRight: 5, bottomRight: 8, bottomLeft: 7 })
  })
})

describe('local warp control point lookup', () => {
  const definition = createLocalWarpDefinition(definitionInput())

  it('finds a control point by its stable id', () => {
    expect(findLocalWarpControlPoint(definition, 'p-1-1')?.source).toEqual({ x: 300, y: 380 })
    expect(findLocalWarpControlPoint(definition, 'missing')).toBeUndefined()
  })

  it('finds a control point by grid slot', () => {
    expect(findLocalWarpControlPointAt(definition, 2, 0)?.id).toBe('p-2-0')
    expect(findLocalWarpControlPointAt(definition, 2, 2)).toBeUndefined()
  })

  it('builds O(1) indexes and reports duplicate ids without throwing', () => {
    const index = createLocalWarpControlPointIndex(definition.controlPoints)
    expect(index.byId.size).toBe(6)
    expect(index.bySlot.get('1:0')?.id).toBe('p-1-0')
    expect(index.duplicateIds).toEqual([])

    const duplicated = createLocalWarpControlPointIndex([
      ...definition.controlPoints.slice(0, 5),
      { ...definition.controlPoints[5]!, id: 'p-0-0' },
    ])
    expect(duplicated.duplicateIds).toEqual(['p-0-0'])
    // 保留第一个出现的控制点。
    expect(duplicated.byId.get('p-0-0')?.column).toBe(0)
  })
})

describe('local warp affected area', () => {
  it('unions the source bounds with the target control point bounds', () => {
    const definition = createLocalWarpDefinition(definitionInput({
      controlPoints: gridPoints(3, 2, BOUNDS, (column, row) => (
        column === 2 && row === 0 ? { x: 600, y: 40 } : { x: BOUNDS.x + 200 * column, y: BOUNDS.y + 300 * row }
      )),
    }))
    const area = computeLocalWarpAffectedArea(definition)
    expect(area.sourceBounds).toEqual(BOUNDS)
    // 右上角点被拖到 (600, 40)：目标 AABB 与源矩形并集扩展。
    expect(area.targetBounds).toEqual({ x: 100, y: 40, width: 500, height: 340 })
    expect(area.bounds).toEqual({ x: 100, y: 40, width: 500, height: 340 })
    expect(area.exceedsSource).toBe(false)
  })

  it('equals the source bounds when no control point moved', () => {
    const definition = createLocalWarpDefinition(definitionInput())
    const area = computeLocalWarpAffectedArea(definition)
    expect(area.bounds).toEqual(BOUNDS)
    expect(area.targetBounds).toEqual(BOUNDS)
  })

  it('flags control points dragged outside the source asset rectangle', () => {
    const definition = createLocalWarpDefinition(definitionInput({
      controlPoints: gridPoints(3, 2, BOUNDS, (column, row) => (
        column === 0 && row === 1 ? { x: -40, y: 380 } : { x: BOUNDS.x + 200 * column, y: BOUNDS.y + 300 * row }
      )),
    }))
    const assetSize = { width: 960, height: 640 }
    expect(computeLocalWarpAffectedArea(definition, assetSize).exceedsSource).toBe(true)
    expect(computeLocalWarpAffectedArea(createLocalWarpDefinition(definitionInput()), assetSize).exceedsSource).toBe(false)
    // document-selection 空间没有资产尺寸，恒不越界。
    const documentSelection = createLocalWarpDefinition(definitionInput({
      space: 'document-selection',
      bounds: { x: 0, y: 0, width: 960, height: 640 },
      controlPoints: gridPoints(3, 2, { x: 0, y: 0, width: 960, height: 640 }, (column, row) => (
        column === 0 && row === 1 ? { x: -40, y: 400 } : { x: 480 * column, y: 640 * row }
      )),
      selectionRevision: 'selection-rev-1',
      maskAssetId: 'mask-1',
    }))
    expect(computeLocalWarpAffectedArea(documentSelection, assetSize).exceedsSource).toBe(false)
  })

  it('computes the target bounds of the current positions only', () => {
    const definition = createLocalWarpDefinition(definitionInput({
      controlPoints: gridPoints(3, 2, BOUNDS, () => ({ x: 10, y: 20 })),
    }))
    expect(computeLocalWarpTargetBounds(definition.controlPoints)).toEqual({ x: 10, y: 20, width: 0, height: 0 })
    expect(computeLocalWarpTargetBounds([])).toEqual({ x: 0, y: 0, width: 0, height: 0 })
  })

  it('unions rectangles and ignores empty ones', () => {
    expect(unionRect({ x: 0, y: 0, width: 10, height: 10 }, { x: 20, y: 30, width: 5, height: 5 }))
      .toEqual({ x: 0, y: 0, width: 25, height: 35 })
    expect(unionRect({ x: 5, y: 5, width: 0, height: 10 }, { x: 1, y: 1, width: 4, height: 4 }))
      .toEqual({ x: 1, y: 1, width: 4, height: 4 })
  })

  it('tests whether a point falls inside the affected area (closed interval)', () => {
    const definition = createLocalWarpDefinition(definitionInput({
      controlPoints: gridPoints(3, 2, BOUNDS, (column, row) => (
        column === 2 && row === 0 ? { x: 600, y: 40 } : { x: BOUNDS.x + 200 * column, y: BOUNDS.y + 300 * row }
      )),
    }))
    expect(isLocalWarpPointAffected(definition, { x: 100, y: 40 })).toBe(true)
    expect(isLocalWarpPointAffected(definition, { x: 600, y: 380 })).toBe(true)
    expect(isLocalWarpPointAffected(definition, { x: 601, y: 200 })).toBe(false)
    expect(isLocalWarpPointAffected(definition, { x: 300, y: 20 })).toBe(false)
    // 源矩形 ∪ 目标矩形是轴对齐包围盒，原始网格外的包围盒内点也算受影响（用于 culling）。
    expect(isLocalWarpPointAffected(definition, { x: 550, y: 60 })).toBe(true)
    expect(isLocalWarpPointInRect({ x: 500, y: 380 }, BOUNDS)).toBe(true)
    expect(isLocalWarpPointInRect({ x: 500.5, y: 380 }, BOUNDS)).toBe(false)
  })

  it('tests whether a dirty rect is fully covered by the affected area', () => {
    const definition = createLocalWarpDefinition(definitionInput())
    expect(isLocalWarpRectAffected(definition, { x: 120, y: 100, width: 50, height: 50 })).toBe(true)
    expect(isLocalWarpRectAffected(definition, { x: 480, y: 350, width: 50, height: 50 })).toBe(false)
    expect(isLocalWarpRectAffected(definition, { x: 480, y: 300, width: 20, height: 80 })).toBe(true)
  })
})