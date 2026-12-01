import { describe, expect, it } from 'vitest'

import {
  createSelectionPixelSpace,
  documentLengthToSelectionPixels,
  documentPointToSelectionPixel,
  documentRectToSelectionPixelRect,
  selectionPixelToDocumentPoint,
  selectionPixelToDocumentRect,
  selectionPixelUnitSize,
  type SelectionPixelSpace,
} from '../../../src/core/selection/index.js'

/**
 * CUT-01A 契约：选区像素 = 源资产像素；文档坐标 ↔ 选区像素的映射与取整规则。
 * 这里不涉及 CSS/设备像素（DPR 规则：选区计算永不读 DPR，见模块注释）。
 *
 * base 取自 playground fixture：960×640 的图放在文档 (160,40)。
 */
const PLACEHOLDER: SelectionPixelSpace = {
  assetWidth: 960,
  assetHeight: 640,
  layer: { x: 160, y: 40, width: 960, height: 640, scaleX: 1, scaleY: 1 },
}

describe('selection pixel mapping', () => {
  it('maps the layer box onto the source asset at 1:1', () => {
    const space = createSelectionPixelSpace(PLACEHOLDER)
    expect(selectionPixelUnitSize(space)).toEqual({ x: 1, y: 1 })
    expect(documentPointToSelectionPixel(space, { x: 160, y: 40 })).toEqual({ x: 0, y: 0 })
    // 像素内部任意点都落在该像素（floor）。
    expect(documentPointToSelectionPixel(space, { x: 160.99, y: 40.99 })).toEqual({ x: 0, y: 0 })
    expect(documentPointToSelectionPixel(space, { x: 161, y: 41 })).toEqual({ x: 1, y: 1 })
    // 右下边界点夹在最后一像素。
    expect(documentPointToSelectionPixel(space, { x: 1120, y: 680 })).toEqual({ x: 959, y: 639 })
    expect(selectionPixelToDocumentPoint(space, { x: 0, y: 0 })).toEqual({ x: 160, y: 40 })
    expect(selectionPixelToDocumentPoint(space, { x: 1, y: 2 })).toEqual({ x: 161, y: 42 })
  })

  it('honours layer scale (source pixels stay fixed; document units change)', () => {
    const space = createSelectionPixelSpace({
      ...PLACEHOLDER,
      layer: { ...PLACEHOLDER.layer, width: 960, height: 640, scaleX: 2, scaleY: 0.5 },
    })
    expect(selectionPixelUnitSize(space)).toEqual({ x: 2, y: 0.5 })
    expect(documentPointToSelectionPixel(space, { x: 162, y: 40.5 })).toEqual({ x: 1, y: 1 })
    expect(selectionPixelToDocumentPoint(space, { x: 1, y: 1 })).toEqual({ x: 162, y: 40.5 })
    // 非等比缩放（unit.x=2, unit.y=0.5）时取较小单位=较大的像素数（保守覆盖）。
    expect(documentLengthToSelectionPixels(space, 4)).toBe(8)
    // 等比（1:1）时就是长度本身。
    expect(documentLengthToSelectionPixels(createSelectionPixelSpace(PLACEHOLDER), 4)).toBe(4)
  })

  it('mirrors the pixel order for flipped layers', () => {
    const flipped = createSelectionPixelSpace({
      ...PLACEHOLDER,
      layer: { ...PLACEHOLDER.layer, flipX: true },
    })
    // 文档框左上角在镜像后对应源图最右像素。
    expect(documentPointToSelectionPixel(flipped, { x: 160, y: 40 })).toEqual({ x: 959, y: 0 })
    expect(selectionPixelToDocumentRect(flipped, { x: 0, y: 0, width: 1, height: 1 })).toEqual({
      x: 1119,
      y: 40,
      width: 1,
      height: 1,
    })
  })

  it('covers every touched pixel for document rects (floor / ceil)', () => {
    const space = createSelectionPixelSpace(PLACEHOLDER)
    expect(documentRectToSelectionPixelRect(space, { x: 160, y: 40, width: 10, height: 10 }))
      .toEqual({ x: 0, y: 0, width: 10, height: 10 })
    // 只碰到像素 0 与 1 各一半 → 覆盖两像素。
    expect(documentRectToSelectionPixelRect(space, { x: 160.5, y: 40.5, width: 1, height: 1 }))
      .toEqual({ x: 0, y: 0, width: 2, height: 2 })
    // 完全在图层外 → 夹取到边界，宽度为 0（不产生负尺寸）。
    const outside = documentRectToSelectionPixelRect(space, { x: 0, y: 0, width: 10, height: 10 })
    expect(outside.width).toBe(0)
    expect(outside.height).toBe(0)
  })

  it('clamps points outside the layer box into the raster', () => {
    const space = createSelectionPixelSpace(PLACEHOLDER)
    expect(documentPointToSelectionPixel(space, { x: -500, y: -500 })).toEqual({ x: 0, y: 0 })
    expect(documentPointToSelectionPixel(space, { x: 5000, y: 5000 })).toEqual({ x: 959, y: 639 })
  })

  it('rejects rotated/skewed layers and invalid dimensions rather than guessing', () => {
    expect(() => createSelectionPixelSpace({ ...PLACEHOLDER, layer: { ...PLACEHOLDER.layer, rotation: 15 } }))
      .toThrowError(/rotation/)
    expect(() => createSelectionPixelSpace({ ...PLACEHOLDER, layer: { ...PLACEHOLDER.layer, skewX: 4 } }))
      .toThrowError(/skew/)
    expect(() => createSelectionPixelSpace({ assetWidth: 0, assetHeight: 640, layer: PLACEHOLDER.layer }))
      .toThrowError(/positive integer/)
    expect(() => createSelectionPixelSpace({
      ...PLACEHOLDER,
      layer: { ...PLACEHOLDER.layer, scaleX: 0 },
    })).toThrowError(/non-zero/)
  })
})
