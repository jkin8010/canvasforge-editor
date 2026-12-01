/**
 * TEX-01 纹理预览绘制：矩阵求逆与逆映射。
 *
 * 预览用"仿射近似 + 细分"，真正的像素由 Rust 精确计算；但**逆映射必须与 Rust 语义一致**，
 * 否则预览与最终结果会对不上。这里锁住逆映射的数学正确性。
 */

import { describe, expect, it } from 'vitest'

import { createPlaneMatrix, createQuadMatrix } from '../../src/core/index.js'
import {
  createInverseMapper,
  invertMatrix3,
  TEXTURE_PREVIEW_SUBDIVISIONS,
} from '../../src/react/texture/texture-preview-draw.js'

describe('invertMatrix3', () => {
  it('inverts the identity', () => {
    const inverse = invertMatrix3({ m: [1, 0, 0, 0, 1, 0, 0, 0, 1] })
    expect(inverse?.m).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1])
  })

  it('returns undefined for a singular matrix instead of producing garbage', () => {
    // 全零矩阵不可逆；返回 undefined 让调用方跳过预览，而不是画出错图。
    expect(invertMatrix3({ m: [0, 0, 0, 0, 0, 0, 0, 0, 0] })).toBeUndefined()
  })

  it('round-trips a non-trivial affine matrix', () => {
    const matrix = { m: [2, 0.5, 10, 0, 3, 20, 0, 0, 1] }
    const inverse = invertMatrix3(matrix)!
    const forward = (x: number, y: number) => ({
      x: matrix.m[0]! * x + matrix.m[1]! * y + matrix.m[2]!,
      y: matrix.m[3]! * x + matrix.m[4]! * y + matrix.m[5]!,
    })
    const mapped = createInverseMapper(inverse)
    for (const [x, y] of [[0, 0], [10, 20], [-5, 7]] as const) {
      const target = forward(x, y)
      const back = mapped(target.x, target.y)!
      expect(back.x).toBeCloseTo(x, 9)
      expect(back.y).toBeCloseTo(y, 9)
    }
  })
})

describe('createInverseMapper', () => {
  it('maps target points back to unit texture coordinates for a plane', () => {
    // 100×100 纹理 2× 缩放到 200×200，偏移 (0,0)。
    const matrix = createPlaneMatrix({
      layerId: 'l', sourceAssetId: 'a', sourceRevision: 'r',
      textureAssetId: 't', textureRevision: 'tr',
      textureSize: { width: 100, height: 100 },
      bounds: { x: 0, y: 0, width: 200, height: 200 },
      projection: 'plane',
      plane: { offset: { x: 0, y: 0 }, scale: { x: 2, y: 2 }, rotation: 0 },
      opacity: 1, blendMode: 'normal', baseRevision: '0', textureRevisionNumber: 0, algorithmVersion: 1,
    })!
    const mapped = createInverseMapper(invertMatrix3(matrix)!)
    expect(mapped(0, 0)).toMatchObject({ x: expect.closeTo(0, 9), y: expect.closeTo(0, 9) })
    expect(mapped(200, 200)).toMatchObject({ x: expect.closeTo(1, 9), y: expect.closeTo(1, 9) })
    expect(mapped(100, 100)).toMatchObject({ x: expect.closeTo(0.5, 9), y: expect.closeTo(0.5, 9) })
  })

  it('maps the four corners back to the unit square for a quad', () => {
    const quad = {
      topLeft: { x: 10, y: 20 },
      topRight: { x: 180, y: 5 },
      bottomRight: { x: 200, y: 150 },
      bottomLeft: { x: 25, y: 190 },
    }
    const matrix = createQuadMatrix(quad)!
    const mapped = createInverseMapper(invertMatrix3(matrix)!)
    expect(mapped(10, 20)).toMatchObject({ x: expect.closeTo(0, 6), y: expect.closeTo(0, 6) })
    expect(mapped(180, 5)).toMatchObject({ x: expect.closeTo(1, 6), y: expect.closeTo(0, 6) })
    expect(mapped(200, 150)).toMatchObject({ x: expect.closeTo(1, 6), y: expect.closeTo(1, 6) })
    expect(mapped(25, 190)).toMatchObject({ x: expect.closeTo(0, 6), y: expect.closeTo(1, 6) })
  })

  it('returns undefined on the projective vanishing line', () => {
    // w = 0 的点无法映射，必须返回 undefined（否则会得到 Infinity 并画出乱码）。
    const mapped = createInverseMapper({ m: [1, 0, 0, 0, 1, 0, 0, 1, 0] })
    expect(mapped(0, 0)).toBeUndefined()
  })
})

describe('subdivision constant', () => {
  it('stays in a range that is both smooth and cheap', () => {
    expect(TEXTURE_PREVIEW_SUBDIVISIONS).toBeGreaterThanOrEqual(4)
    expect(TEXTURE_PREVIEW_SUBDIVISIONS).toBeLessThanOrEqual(16)
  })
})
