import { describe, expect, it } from 'vitest'

import { maskBrushPreviewStrokeWidth } from '../../src/engine/leafer/mask-brush-preview.js'

/**
 * FIX-VIEWPORT-COORD 缺陷 A 的换算单测。
 *
 * 预览 Pen 挂在 `sky` 层（画布坐标），而画笔半径是**文档像素**，所以屏幕粗细
 * 必须是 `2 * radius * zoom`；这正是"预览随缩放变粗细、松手后不跳位"的数学依据。
 * 用例里的两档 zoom 取自 Playwright 实测视口（fit 与 zoom-in ×3）。
 */
describe('maskBrushPreviewStrokeWidth', () => {
  it('scales the document-space radius into canvas pixels', () => {
    expect(maskBrushPreviewStrokeWidth(32, 0.79375)).toBeCloseTo(50.8, 6)
    expect(maskBrushPreviewStrokeWidth(32, 1.55029296875)).toBeCloseTo(99.21875, 6)
    expect(maskBrushPreviewStrokeWidth(1, 2)).toBe(4)
    expect(maskBrushPreviewStrokeWidth(0, 3)).toBe(0)
  })

  it('falls back to document pixels when the viewport is not ready', () => {
    // zoom 未就绪（0/负数/非有限）时不能把描边画成 0。
    expect(maskBrushPreviewStrokeWidth(32, 0)).toBe(64)
    expect(maskBrushPreviewStrokeWidth(32, -1)).toBe(64)
    expect(maskBrushPreviewStrokeWidth(32, Number.NaN)).toBe(64)
  })

  it('never returns a negative width for invalid radii', () => {
    expect(maskBrushPreviewStrokeWidth(-8, 1)).toBe(0)
    expect(maskBrushPreviewStrokeWidth(Number.NaN, 1)).toBe(0)
  })
})
