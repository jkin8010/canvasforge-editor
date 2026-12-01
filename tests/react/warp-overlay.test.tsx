// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'

import { createLocalWarpDefinition, type LocalWarpDefinition } from '../../src/core/index.js'
import type { ViewportState } from '../../src/engine/types.js'
import { WarpOverlay, formatWarpCoordinate } from '../../src/react/warp/warp-overlay.js'

/**
 * WARP-02 叠层交互测试。
 *
 * jsdom 没有 Canvas 2D 上下文，因此这里只验证**交互契约**（命中、抓取偏移、拖动换算、
 * 未命中不吞事件），绘制正确性由 E2E 与几何单测覆盖。
 */

const VIEWPORT: ViewportState = { zoom: 1, pan: { x: 0, y: 0 } }

function definition(columns = 2, rows = 2): LocalWarpDefinition {
  const controlPoints = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const source = { x: (column / (columns - 1)) * 100, y: (row / (rows - 1)) * 100 }
      controlPoints.push({ id: `grid:${column}:${row}`, column, row, source })
    }
  }
  return createLocalWarpDefinition({
    sourceAssetId: 'asset-1',
    sourceRevision: 'rev-1',
    documentId: 'doc-1',
    layerId: 'layer-1',
    space: 'layer',
    bounds: { x: 0, y: 0, width: 100, height: 100 },
    columns,
    rows,
    controlPoints,
    baseRevision: 'doc-rev-1',
  })
}

/** jsdom 不实现 getBoundingClientRect，统一返回原点对齐的矩形。 */
function stubRect(element: Element, rect: { width: number; height: number }): void {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: rect.width, bottom: rect.height,
    width: rect.width, height: rect.height, toJSON: () => ({}),
  } as DOMRect)
}

function renderOverlay(handlers: {
  onSelectControl?: (handle: unknown) => void
  onMoveControl?: (handle: unknown, next: { x: number; y: number }) => void
  onEndDrag?: (handle: unknown) => void
} = {}, warpDefinition = definition()): HTMLElement {
  const { container } = render(
    React.createElement(WarpOverlay, {
      definition: warpDefinition,
      viewport: VIEWPORT,
      onSelectControl: handlers.onSelectControl,
      onMoveControl: handlers.onMoveControl,
      onEndDrag: handlers.onEndDrag,
    }),
  )
  const overlay = container.querySelector('[data-canvasforge-region="warp-overlay"]') as HTMLElement
  stubRect(overlay, { width: 400, height: 400 })
  return overlay
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('WarpOverlay', () => {
  it('exposes the grid identity and revision through data attributes', () => {
    const overlay = renderOverlay({}, definition(3, 4))
    expect(overlay.getAttribute('data-canvasforge-warp-columns')).toBe('3')
    expect(overlay.getAttribute('data-canvasforge-warp-rows')).toBe('4')
    expect(overlay.getAttribute('data-canvasforge-warp-revision')).toBe('0')
  })

  it('selects the control point under the pointer and starts dragging it', () => {
    const onSelectControl = vi.fn()
    const overlay = renderOverlay({ onSelectControl })
    fireEvent.pointerDown(overlay, { clientX: 0, clientY: 0, pointerId: 1 })
    expect(onSelectControl).toHaveBeenCalledTimes(1)
    expect(overlay.getAttribute('data-canvasforge-warp-active')).toBe('grid:0:0')
  })

  it('keeps the grab offset so the handle follows the pointer without jumping', () => {
    const onMoveControl = vi.fn()
    const overlay = renderOverlay({ onMoveControl })
    // 在 (0,0) 附近但偏 3px 处抓住左上角点。
    fireEvent.pointerDown(overlay, { clientX: 0, clientY: 3, pointerId: 1 })
    fireEvent.pointerMove(overlay, { clientX: 20, clientY: 43, pointerId: 1 })
    expect(onMoveControl).toHaveBeenCalledTimes(1)
    // 抓取偏移 (0,3) 被保持：控制点落在 (20, 40)，不是指针的 (20, 43)。
    expect(onMoveControl.mock.calls[0]![1]).toEqual({ x: 20, y: 40 })
  })

  it('does not swallow pointerdown outside every handle', () => {
    const onSelectControl = vi.fn()
    const overlay = renderOverlay({ onSelectControl })
    // (50,50) 是 2x2 网格的中心，没有控制点。
    fireEvent.pointerDown(overlay, { clientX: 50, clientY: 50, pointerId: 1 })
    expect(onSelectControl).not.toHaveBeenCalled()
    expect(overlay.getAttribute('data-canvasforge-warp-active')).toBe('')
  })

  it('ignores pointer moves that did not start on a handle', () => {
    const onMoveControl = vi.fn()
    const overlay = renderOverlay({ onMoveControl })
    fireEvent.pointerMove(overlay, { clientX: 10, clientY: 10, pointerId: 1 })
    expect(onMoveControl).not.toHaveBeenCalled()
  })

  it('reports the drag end and clears the active handle', () => {
    const onEndDrag = vi.fn()
    const overlay = renderOverlay({ onEndDrag })
    fireEvent.pointerDown(overlay, { clientX: 100, clientY: 100, pointerId: 1 })
    expect(overlay.getAttribute('data-canvasforge-warp-active')).toBe('grid:1:1')
    fireEvent.pointerUp(overlay, { clientX: 100, clientY: 100, pointerId: 1 })
    expect(onEndDrag).toHaveBeenCalledTimes(1)
    expect(overlay.getAttribute('data-canvasforge-warp-active')).toBe('')
  })
})

describe('formatWarpCoordinate', () => {
  it('formats coordinates to one decimal place for the property bar', () => {
    expect(formatWarpCoordinate({ x: 12.345, y: -0.04 })).toEqual({ x: '12.3', y: '-0.0' })
  })
})