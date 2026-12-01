import { describe, expect, it } from 'vitest'

import { createRulerTicks } from '../../../src/react/workspace/ruler-ticks.js'
import { RULER_INSETS, rulerTickViewport } from '../../../src/react/workspace/ruler-insets.js'

/**
 * FIX-VIEWPORT-COORD 缺陷 B 的换算单测。
 *
 * 约定：`pan` 是画布坐标里文档原点的偏移（已含 RULER_INSETS）；标尺元素自身被
 * inset 推开，所以刻度空间必须把 pan 减一次 inset。下面的用例同时验证
 * "0 刻度的屏幕位置 = 容器 + pan"这一几何恒等式。
 */
describe('ruler tick inset accounting', () => {
  const fit = { zoom: 0.79375, pan: { x: 52, y: 40.25 } }

  it('converts the canvas-space pan into the ruler content space exactly once', () => {
    expect(RULER_INSETS).toEqual({ left: 28, right: 0, top: 16, bottom: 0 })
    expect(rulerTickViewport(fit, 'x')).toEqual({ zoom: fit.zoom, pan: { x: 52 - 28, y: 0 } })
    expect(rulerTickViewport(fit, 'y')).toEqual({ zoom: fit.zoom, pan: { x: 40.25 - 16, y: 0 } })
  })

  it('keeps the zero mark at the document origin (container + pan) for any pan/zoom', () => {
    const states = [
      fit,
      { zoom: 0.508, pan: { x: 229.84, y: 140.24 } },
      { zoom: 1.55029296875, pan: { x: 172, y: 120.25 } },
    ]
    const container = { x: 48, y: 106 }
    for (const viewport of states) {
      const width = 1092
      const height = 636
      // 刻度是相对标尺元素定位的：标尺元素被 inset 推开，因此屏幕位置再加回 inset。
      const horizontalZero = createRulerTicks(rulerTickViewport(viewport, 'x'), width)
        .find((tick) => tick.value === 0)
      const verticalZero = createRulerTicks(rulerTickViewport(viewport, 'y'), height)
        .find((tick) => tick.value === 0)
      expect(horizontalZero).toBeDefined()
      expect(verticalZero).toBeDefined()
      expect(container.x + RULER_INSETS.left + horizontalZero!.position).toBeCloseTo(container.x + viewport.pan.x, 6)
      expect(container.y + RULER_INSETS.top + verticalZero!.position).toBeCloseTo(container.y + viewport.pan.y, 6)
    }
  })
})
