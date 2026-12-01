/**
 * WARP-02 叠层几何测试。
 *
 * 锁住"点哪算哪"：屏幕/文档换算必须与视口约定互逆，命中测试要有半径边界，
 * 网格折线要跟随虚拟缩放，且叠层只在编辑中显示。
 */

import { describe, expect, it } from 'vitest'

import { createLocalWarpDefinition, type LocalWarpDefinition } from '../../src/core/index.js'
import type { ViewportState } from '../../src/engine/types.js'
import {
  WARP_HANDLE_HIT_RADIUS,
  documentToLayerPoint,
  documentToScreen,
  pickWarpControl,
  screenToDocument,
  shouldRenderWarpOverlay,
  warpControlHandles,
  warpScreenBounds,
  warpScreenPolylines,
} from '../../src/react/warp/warp-overlay-geometry.js'

const BOUNDS = { x: 0, y: 0, width: 100, height: 100 }

function definition(columns = 3, rows = 3): LocalWarpDefinition {
  const controlPoints = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const source = {
        x: BOUNDS.x + (column / (columns - 1)) * BOUNDS.width,
        y: BOUNDS.y + (row / (rows - 1)) * BOUNDS.height,
      }
      controlPoints.push({ id: `grid:${column}:${row}`, column, row, source })
    }
  }
  return createLocalWarpDefinition({
    sourceAssetId: 'asset-1',
    sourceRevision: 'rev-1',
    documentId: 'doc-1',
    layerId: 'layer-1',
    space: 'layer',
    bounds: BOUNDS,
    columns,
    rows,
    controlPoints,
    baseRevision: 'doc-rev-1',
  })
}

const IDENTITY: ViewportState = { zoom: 1, pan: { x: 0, y: 0 } }

describe('viewport mapping', () => {
  it('round-trips screen and document coordinates under zoom and pan', () => {
    const viewport: ViewportState = { zoom: 2.5, pan: { x: -40, y: 25 } }
    const point = { x: 33, y: 71 }
    const screen = documentToScreen(point, viewport)
    expect(screen).toEqual({ x: -40 + 33 * 2.5, y: 25 + 71 * 2.5 })
    const back = screenToDocument(screen, viewport)
    expect(back.x).toBeCloseTo(point.x, 10)
    expect(back.y).toBeCloseTo(point.y, 10)
  })

  it('leaves coordinates untouched for the identity viewport', () => {
    expect(documentToScreen({ x: 12, y: 34 }, IDENTITY)).toEqual({ x: 12, y: 34 })
    expect(screenToDocument({ x: 12, y: 34 }, IDENTITY)).toEqual({ x: 12, y: 34 })
  })
})

describe('warpControlHandles', () => {
  it('projects every control point with zoom applied', () => {
    const viewport: ViewportState = { zoom: 2, pan: { x: 10, y: 20 } }
    const handles = warpControlHandles(definition(), viewport)
    expect(handles).toHaveLength(9)
    const topLeft = handles.find((handle) => handle.id === 'grid:0:0')!
    expect(topLeft.screen).toEqual({ x: 10, y: 20 })
    const centre = handles.find((handle) => handle.id === 'grid:1:1')!
    expect(centre.screen).toEqual({ x: 10 + 100, y: 20 + 100 })
  })

  it('routes layer points through the injected layer-to-document transform', () => {
    // 图层在文档里偏移 (200, 300) 并且不缩放。
    const layerToDocument = (point: { x: number; y: number }) => ({ x: point.x + 200, y: point.y + 300 })
    const handles = warpControlHandles(definition(), IDENTITY, layerToDocument)
    const topLeft = handles.find((handle) => handle.id === 'grid:0:0')!
    expect(topLeft.screen).toEqual({ x: 200, y: 300 })
  })
})

describe('pickWarpControl', () => {
  it('returns the nearest handle inside the hit radius', () => {
    const handles = warpControlHandles(definition(), IDENTITY)
    const centre = handles.find((handle) => handle.id === 'grid:1:1')!
    expect(pickWarpControl(handles, centre.screen)?.id).toBe('grid:1:1')
    expect(pickWarpControl(handles, { x: centre.screen.x + 3, y: centre.screen.y - 3 })?.id).toBe('grid:1:1')
  })

  it('returns undefined outside the hit radius so the canvas keeps its events', () => {
    const handles = warpControlHandles(definition(), IDENTITY)
    const centre = handles.find((handle) => handle.id === 'grid:1:1')!
    expect(pickWarpControl(handles, { x: centre.screen.x + WARP_HANDLE_HIT_RADIUS + 1, y: centre.screen.y })).toBeUndefined()
    expect(pickWarpControl(handles, { x: 0, y: 0 })?.id).toBe('grid:0:0')
  })

  it('prefers the closer of two overlapping handles', () => {
    const definitionWithOverlap = definition(2, 2)
    const collapsed: LocalWarpDefinition = {
      ...definitionWithOverlap,
      controlPoints: definitionWithOverlap.controlPoints.map((point) => (
        point.id === 'grid:1:1' ? { ...point, position: { x: 1, y: 1 } } : point
      )),
    }
    const handles = warpControlHandles(collapsed, IDENTITY)
    expect(pickWarpControl(handles, { x: 1, y: 1 })?.id).toBe('grid:1:1')
  })
})

describe('warpScreenPolylines / warpScreenBounds', () => {
  it('keeps one polyline per grid line and follows zoom', () => {
    const viewport: ViewportState = { zoom: 3, pan: { x: 5, y: 5 } }
    const { horizontal, vertical } = warpScreenPolylines(definition(), viewport)
    expect(horizontal).toHaveLength(3)
    expect(vertical).toHaveLength(3)
    // 第 2 条横线的 y 在文档里是 50，屏幕上应为 5 + 50*3。
    expect(horizontal[1]![0]!.y).toBeCloseTo(155, 6)
  })

  it('reports the warped grid bounds on screen', () => {
    const viewport: ViewportState = { zoom: 2, pan: { x: 0, y: 0 } }
    const bounds = warpScreenBounds(definition(), viewport)
    expect(bounds.x).toBeCloseTo(0, 6)
    expect(bounds.y).toBeCloseTo(0, 6)
    expect(bounds.width).toBeCloseTo(200, 6)
    expect(bounds.height).toBeCloseTo(200, 6)
  })

  it('grows the screen bounds when a corner control point is dragged outward', () => {
    // 必须拖**角点**：只拖右边缘中间那个点，(100,0) 与 (100,100) 两个角仍钉在原处，
    // 包围盒不会变宽 —— 这正是 `warpScreenBounds` 取角点而非取全部控制点的含义。
    const base = definition()
    const stretched: LocalWarpDefinition = {
      ...base,
      controlPoints: base.controlPoints.map((point) => (
        point.id === 'grid:2:0' ? { ...point, position: { x: 160, y: 0 } } : point
      )),
    }
    expect(warpScreenBounds(stretched, IDENTITY).width).toBeCloseTo(160, 6)
  })
})

describe('shouldRenderWarpOverlay', () => {
  it('only shows the grid while a warp session is open', () => {
    expect(shouldRenderWarpOverlay('editing')).toBe(true)
    expect(shouldRenderWarpOverlay('applying')).toBe(true)
    expect(shouldRenderWarpOverlay('idle')).toBe(false)
    expect(shouldRenderWarpOverlay('applied')).toBe(false)
  })
})

describe('documentToLayerPoint', () => {
  it('is the identity without an injected inverse', () => {
    expect(documentToLayerPoint({ x: 7, y: 9 })).toEqual({ x: 7, y: 9 })
    expect(documentToLayerPoint({ x: 7, y: 9 }, (point) => ({ x: point.x - 2, y: point.y + 2 }))).toEqual({ x: 5, y: 11 })
  })
})