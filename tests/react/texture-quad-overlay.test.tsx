// @vitest-environment jsdom
/**
 * TEX-01 四角透视拖拽叠层。
 *
 * jsdom 没有 Canvas 2D，因此这里只验证**交互契约**：命中/未命中、抓取偏移保持、
 * 拖动换算到文档坐标。绘制正确性由几何单测 + E2E 覆盖。
 */

import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'

import type { TextureQuad } from '../../src/core/index.js'
import type { ViewportState } from '../../src/engine/types.js'
import { TextureQuadOverlay } from '../../src/react/texture/texture-quad-overlay.js'

const VIEWPORT: ViewportState = { zoom: 1, pan: { x: 0, y: 0 } }

const QUAD: TextureQuad = {
  topLeft: { x: 0, y: 0 },
  topRight: { x: 100, y: 0 },
  bottomRight: { x: 100, y: 100 },
  bottomLeft: { x: 0, y: 100 },
}

function stubRect(element: Element, width = 400, height = 400): void {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: width, bottom: height,
    width, height, toJSON: () => ({}),
  } as DOMRect)
}

function renderOverlay(handlers: {
  onSelectCorner?: (corner: string) => void
  onMoveCorner?: (corner: string, position: { x: number; y: number }) => void
  onEndDrag?: (corner: string) => void
} = {}, viewport = VIEWPORT): HTMLElement {
  const { container } = render(
    React.createElement(TextureQuadOverlay, {
      quad: QUAD,
      viewport,
      onSelectCorner: handlers.onSelectCorner,
      onMoveCorner: handlers.onMoveCorner,
      onEndDrag: handlers.onEndDrag,
    }),
  )
  const overlay = container.querySelector('[data-canvasforge-region="texture-quad-overlay"]') as HTMLElement
  stubRect(overlay)
  return overlay
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('TextureQuadOverlay', () => {
  it('exposes the overlay with no active corner by default', () => {
    const overlay = renderOverlay()
    expect(overlay.getAttribute('data-canvasforge-texture-active-corner')).toBe('')
  })

  it('selects the corner under the pointer', () => {
    const onSelectCorner = vi.fn()
    const overlay = renderOverlay({ onSelectCorner })
    fireEvent.pointerDown(overlay, { clientX: 0, clientY: 0, pointerId: 1 })
    expect(onSelectCorner).toHaveBeenCalledWith('topLeft')
    expect(overlay.getAttribute('data-canvasforge-texture-active-corner')).toBe('topLeft')
  })

  it('picks the nearest corner when two are close together', () => {
    const onSelectCorner = vi.fn()
    const overlay = renderOverlay({ onSelectCorner })
    // 靠近右上角 (100,0) 而非左上。
    fireEvent.pointerDown(overlay, { clientX: 98, clientY: 2, pointerId: 1 })
    expect(onSelectCorner).toHaveBeenCalledWith('topRight')
  })

  it('keeps the grab offset so the corner follows the pointer without jumping', () => {
    const onMoveCorner = vi.fn()
    const overlay = renderOverlay({ onMoveCorner })
    // 在 (0,0) 附近偏 3px 处抓住左上角。
    fireEvent.pointerDown(overlay, { clientX: 0, clientY: 3, pointerId: 1 })
    fireEvent.pointerMove(overlay, { clientX: 20, clientY: 43, pointerId: 1 })
    // 抓取偏移 (0,3) 被保持：角落在 (20,40)。
    expect(onMoveCorner).toHaveBeenCalledWith('topLeft', { x: 20, y: 40 })
  })

  it('does not swallow pointerdown away from every corner', () => {
    const onSelectCorner = vi.fn()
    const overlay = renderOverlay({ onSelectCorner })
    // 四边形中心，没有手柄。
    fireEvent.pointerDown(overlay, { clientX: 50, clientY: 50, pointerId: 1 })
    expect(onSelectCorner).not.toHaveBeenCalled()
  })

  it('ignores moves that did not start on a corner', () => {
    const onMoveCorner = vi.fn()
    const overlay = renderOverlay({ onMoveCorner })
    fireEvent.pointerMove(overlay, { clientX: 10, clientY: 10, pointerId: 1 })
    expect(onMoveCorner).not.toHaveBeenCalled()
  })

  it('reports drag end and clears the active corner', () => {
    const onEndDrag = vi.fn()
    const overlay = renderOverlay({ onEndDrag })
    fireEvent.pointerDown(overlay, { clientX: 100, clientY: 100, pointerId: 1 })
    expect(overlay.getAttribute('data-canvasforge-texture-active-corner')).toBe('bottomRight')
    fireEvent.pointerUp(overlay, { clientX: 100, clientY: 100, pointerId: 1 })
    expect(onEndDrag).toHaveBeenCalledWith('bottomRight')
    expect(overlay.getAttribute('data-canvasforge-texture-active-corner')).toBe('')
  })

  it('honours zoom and pan when converting the pointer to document space', () => {
    const onMoveCorner = vi.fn()
    const zoomed: ViewportState = { zoom: 2, pan: { x: 10, y: 20 } }
    const overlay = renderOverlay({ onMoveCorner }, zoomed)
    // 文档 (0,0) 在屏幕上位于 (10,20)；抓住后拖到屏幕 (30,60)。
    fireEvent.pointerDown(overlay, { clientX: 10, clientY: 20, pointerId: 1 })
    fireEvent.pointerMove(overlay, { clientX: 30, clientY: 60, pointerId: 1 })
    // 屏幕位移 (20,40) ÷ zoom 2 ⇒ 文档位移 (10,20)。
    expect(onMoveCorner).toHaveBeenCalledWith('topLeft', { x: 10, y: 20 })
  })
})

describe('redraw coalescing', () => {
  it('coalesces many redraw requests into a single frame', async () => {
    // 指针事件可达 120–240Hz，而屏幕只有 60Hz；若不合并会积压出卡顿。
    // jsdom 没有 rAF，这里装一个可控版本，统计"实际执行次数"。
    const frames: FrameRequestCallback[] = []
    const originalRaf = globalThis.requestAnimationFrame
    const originalCancel = globalThis.cancelAnimationFrame
    globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => {
      frames.push(callback)
      return frames.length
    }) as typeof requestAnimationFrame
    globalThis.cancelAnimationFrame = (() => {}) as typeof cancelAnimationFrame

    try {
      const onMoveCorner = vi.fn()
      const overlay = renderOverlay({ onMoveCorner })
      // 同一帧内连续 10 次指针移动。
      fireEvent.pointerDown(overlay, { clientX: 0, clientY: 0, pointerId: 1 })
      for (let index = 1; index <= 10; index += 1) {
        fireEvent.pointerMove(overlay, { clientX: index, clientY: index, pointerId: 1 })
      }
      // 只应排队一帧（初始挂载时可能已排过一次，这里断言"远小于 10"）。
      expect(frames.length).toBeLessThanOrEqual(2)
      for (const callback of frames.splice(0)) callback(0)
      // 业务回调不受合并影响：10 次移动都必须送达。
      expect(onMoveCorner).toHaveBeenCalledTimes(10)
    } finally {
      globalThis.requestAnimationFrame = originalRaf
      globalThis.cancelAnimationFrame = originalCancel
    }
  })
})
