/**
 * WARP-02 坐标映射：图层局部 → 文档。
 *
 * 这是"网格画错位置"的根因所在：网格坐标是源资产像素（图层局部），
 * 叠层按文档坐标绘制，不经映射就会全部堆到文档原点。
 */

import { describe, expect, it } from 'vitest'

import { createDocumentToLayer, createLayerToDocument } from '../../src/react/warp/layer-coordinates.js'

const SIZE = { width: 100, height: 80 }

function identityLayer(overrides: Record<string, unknown> = {}) {
  return {
    size: SIZE,
    transform: {
      x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0,
      pivot: { x: 0, y: 0 },
      ...overrides,
    },
  }
}

describe('createLayerToDocument', () => {
  it('is the identity when the layer sits at the origin untransformed', () => {
    const map = createLayerToDocument(identityLayer())
    expect(map({ x: 10, y: 20 })).toEqual({ x: 10, y: 20 })
  })

  it('translates by the layer position (pivot at top-left)', () => {
    const map = createLayerToDocument(identityLayer({ x: 160, y: 60 }))
    expect(map({ x: 0, y: 0 })).toEqual({ x: 160, y: 60 })
    expect(map({ x: 10, y: 20 })).toEqual({ x: 170, y: 80 })
  })

  it('rotates about the pivot while keeping transform.x/y as the top-left', () => {
    // 引擎语义：`object.x = transform.x` 即图层**左上角**；pivot 只定旋转轴心。
    // 绕中心旋转 180° 后，局部中心仍落在 (x + w/2, y + h/2)，
    // 而局部左上角会转到相对中心对称的位置。
    const map = createLayerToDocument({
      size: SIZE,
      transform: { x: 50, y: 40, scaleX: 1, scaleY: 1, rotation: 180 },
    })
    const centre = map({ x: 50, y: 40 })
    expect(centre.x).toBeCloseTo(100, 6)
    expect(centre.y).toBeCloseTo(80, 6)
    const topLeft = map({ x: 0, y: 0 })
    expect(topLeft.x).toBeCloseTo(150, 6)
    expect(topLeft.y).toBeCloseTo(120, 6)
  })

  it('applies scale before rotation', () => {
    const map = createLayerToDocument({
      size: SIZE,
      transform: { x: 0, y: 0, scaleX: 2, scaleY: 3, rotation: 0, pivot: { x: 0, y: 0 } },
    })
    expect(map({ x: 10, y: 10 })).toEqual({ x: 20, y: 30 })
  })

  it('honours flips', () => {
    const map = createLayerToDocument({
      size: SIZE,
      transform: { x: 100, y: 0, scaleX: 1, scaleY: 1, rotation: 0, pivot: { x: 0, y: 0 }, flipX: true },
    })
    // 水平翻转后，局部 x=0 映射到 100，x=10 映射到 90。
    expect(map({ x: 0, y: 0 })).toEqual({ x: 100, y: 0 })
    expect(map({ x: 10, y: 0 })).toEqual({ x: 90, y: 0 })
  })

  it('maps the layer rectangle corners onto the expected document region', () => {
    const map = createLayerToDocument(identityLayer({ x: 160, y: 60 }))
    expect(map({ x: 0, y: 0 })).toEqual({ x: 160, y: 60 })
    expect(map({ x: SIZE.width, y: SIZE.height })).toEqual({ x: 260, y: 140 })
  })

  it('keeps the top-left at transform.x/y even when scaled (regression)', () => {
    // 这条锁住"缩放 ≠ 1 时整体偏移数百像素"的缺陷：
    // 7008 × 0.13 的大图，左上角必须就是 (transform.x, transform.y)。
    const map = createLayerToDocument({
      size: { width: 7008, height: 4672 },
      transform: { x: 190, y: 60, scaleX: 0.13, scaleY: 0.13, rotation: 0 },
    })
    const topLeft = map({ x: 0, y: 0 })
    expect(topLeft.x).toBeCloseTo(190, 6)
    expect(topLeft.y).toBeCloseTo(60, 6)
    const bottomRight = map({ x: 7008, y: 4672 })
    expect(bottomRight.x).toBeCloseTo(1101.04, 6)
    expect(bottomRight.y).toBeCloseTo(667.36, 6)
  })

  it('inverse mapping round-trips the forward mapping', () => {
    // 贴图预览需要双向：正向画四边形，反向查纹理。两者必须严格互逆。
    const layer = {
      size: { width: 7008, height: 4672 },
      transform: { x: 190, y: 60, scaleX: 0.13, scaleY: 0.13, rotation: 25 },
    }
    const forward = createLayerToDocument(layer)
    const backward = createDocumentToLayer(layer)
    for (const point of [{ x: 0, y: 0 }, { x: 3504, y: 2336 }, { x: 7008, y: 4672 }]) {
      const roundTrip = backward(forward(point))
      expect(roundTrip.x).toBeCloseTo(point.x, 6)
      expect(roundTrip.y).toBeCloseTo(point.y, 6)
    }
  })
})
