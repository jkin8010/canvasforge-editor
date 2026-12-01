/**
 * TEX-01 贴图几何测试。
 *
 * 透视映射最容易出现"看起来对、实际反了"的问题，因此这里既断言**四角精确落位**，
 * 也断言**内部点**的单应性质（直线仍是直线、中心点落位正确）。
 */

import { describe, expect, it } from 'vitest'

import {
  applyTextureMatrix,
  createPlaneMatrix,
  createQuadMatrix,
  createTextureMatrix,
  isQuadSelfIntersecting,
  isValidTextureDefinition,
  quadSignedArea,
  validateTextureDefinition,
} from '../../src/core/texture/index.js'
import type { TextureDraftDefinition, TextureQuad } from '../../src/core/texture/index.js'

function planeDefinition(overrides: Partial<TextureDraftDefinition> = {}): TextureDraftDefinition {
  return {
    layerId: 'layer-1',
    sourceAssetId: 'subject',
    sourceRevision: 'subject-rev',
    textureAssetId: 'texture',
    textureRevision: 'texture-rev',
    textureSize: { width: 100, height: 50 },
    bounds: { x: 0, y: 0, width: 200, height: 200 },
    projection: 'plane',
    plane: { offset: { x: 10, y: 20 }, scale: { x: 1, y: 1 }, rotation: 0 },
    opacity: 1,
    blendMode: 'normal',
    baseRevision: '0',
    textureRevisionNumber: 0,
    algorithmVersion: 1,
    ...overrides,
  }
}

const unitQuad: TextureQuad = {
  topLeft: { x: 0, y: 0 },
  topRight: { x: 100, y: 0 },
  bottomRight: { x: 100, y: 100 },
  bottomLeft: { x: 0, y: 100 },
}

describe('createPlaneMatrix', () => {
  it('maps the unit square onto the offset rectangle', () => {
    const matrix = createPlaneMatrix(planeDefinition())!
    expect(applyTextureMatrix(matrix, 0, 0)).toEqual({ x: 10, y: 20 })
    expect(applyTextureMatrix(matrix, 1, 1)).toEqual({ x: 110, y: 70 })
  })

  it('applies scale from the texture pixel size', () => {
    const matrix = createPlaneMatrix(planeDefinition({
      plane: { offset: { x: 0, y: 0 }, scale: { x: 2, y: 3 }, rotation: 0 },
    }))!
    // 100×50 纹理按 2×/3× 缩放 ⇒ 目标 200×150。
    expect(applyTextureMatrix(matrix, 1, 1)).toEqual({ x: 200, y: 150 })
  })

  it('rotates around the texture centre', () => {
    // 正方形纹理旋转 90°，中心保持不变。`rotation` 单位是**度**。
    const square = planeDefinition({ textureSize: { width: 100, height: 100 } })
    const rotated = createPlaneMatrix({
      ...square,
      plane: { offset: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 90 },
    })!
    const centre = applyTextureMatrix(rotated, 0.5, 0.5)!
    expect(centre.x).toBeCloseTo(50, 9)
    expect(centre.y).toBeCloseTo(50, 9)
    // 左上角旋到右上位置附近。
    const corner = applyTextureMatrix(rotated, 0, 0)!
    expect(corner.x).toBeCloseTo(100, 9)
    expect(corner.y).toBeCloseTo(0, 9)
  })

  it('returns undefined without plane parameters', () => {
    expect(createPlaneMatrix(planeDefinition({ plane: undefined }))).toBeUndefined()
  })
})

describe('createQuadMatrix', () => {
  it('is the identity mapping for the unit square scaled to the same square', () => {
    const matrix = createQuadMatrix(unitQuad)!
    expect(applyTextureMatrix(matrix, 0, 0)).toEqual({ x: 0, y: 0 })
    expect(applyTextureMatrix(matrix, 1, 1)).toEqual({ x: 100, y: 100 })
    expect(applyTextureMatrix(matrix, 0.5, 0.5)).toEqual({ x: 50, y: 50 })
  })

  it('hits all four corners exactly for a general convex quad', () => {
    const quad: TextureQuad = {
      topLeft: { x: 10, y: 20 },
      topRight: { x: 180, y: 5 },
      bottomRight: { x: 200, y: 150 },
      bottomLeft: { x: 25, y: 190 },
    }
    const matrix = createQuadMatrix(quad)!
    expect(applyTextureMatrix(matrix, 0, 0)).toMatchObject({ x: expect.closeTo(10, 6), y: expect.closeTo(20, 6) })
    expect(applyTextureMatrix(matrix, 1, 0)).toMatchObject({ x: expect.closeTo(180, 6), y: expect.closeTo(5, 6) })
    expect(applyTextureMatrix(matrix, 1, 1)).toMatchObject({ x: expect.closeTo(200, 6), y: expect.closeTo(150, 6) })
    expect(applyTextureMatrix(matrix, 0, 1)).toMatchObject({ x: expect.closeTo(25, 6), y: expect.closeTo(190, 6) })
  })

  it('keeps straight lines straight (a homography is projective, not nonlinear)', () => {
    // 取一条参数直线上的三个点，其像必须共线（叉积近似 0）。
    const quad: TextureQuad = {
      topLeft: { x: 0, y: 0 },
      topRight: { x: 120, y: 30 },
      bottomRight: { x: 150, y: 160 },
      bottomLeft: { x: -20, y: 130 },
    }
    const matrix = createQuadMatrix(quad)!
    const samples = [0, 0.5, 1].map((t) => applyTextureMatrix(matrix, t, t * 0.5)!)
    const [a, b, c] = samples as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }]
    const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
    expect(Math.abs(cross)).toBeLessThan(1e-6)
  })

  it('handles a trapezoid (perspective) without collapsing the centre', () => {
    // 上宽下窄的梯形：中心点必定在四边形内部。
    const quad: TextureQuad = {
      topLeft: { x: 0, y: 0 },
      topRight: { x: 100, y: 0 },
      bottomRight: { x: 80, y: 100 },
      bottomLeft: { x: 20, y: 100 },
    }
    const centre = applyTextureMatrix(createQuadMatrix(quad)!, 0.5, 0.5)!
    expect(centre.x).toBeGreaterThan(20)
    expect(centre.x).toBeLessThan(80)
    expect(centre.y).toBeGreaterThan(0)
    expect(centre.y).toBeLessThan(100)
  })
})

describe('quad predicates', () => {
  it('measures signed area and orientation', () => {
    expect(quadSignedArea(unitQuad)).toBeCloseTo(10000, 6)
    // 反向绕序 ⇒ 负面积。
    const reversed: TextureQuad = {
      topLeft: unitQuad.topLeft,
      topRight: unitQuad.bottomLeft,
      bottomRight: unitQuad.bottomRight,
      bottomLeft: unitQuad.topRight,
    }
    expect(quadSignedArea(reversed)).toBeLessThan(0)
  })

  it('detects a self-intersecting (bowtie) quad', () => {
    const bowtie: TextureQuad = {
      topLeft: { x: 0, y: 0 },
      topRight: { x: 100, y: 100 },
      bottomRight: { x: 100, y: 0 },
      bottomLeft: { x: 0, y: 100 },
    }
    expect(isQuadSelfIntersecting(bowtie)).toBe(true)
    expect(isQuadSelfIntersecting(unitQuad)).toBe(false)
  })
})

describe('createTextureMatrix', () => {
  it('dispatches on the projection mode', () => {
    expect(createTextureMatrix(planeDefinition())).toBeDefined()
    expect(createTextureMatrix(planeDefinition({
      projection: 'quad',
      plane: undefined,
      quad: unitQuad,
    }))).toBeDefined()
    // quad 模式却没有 quad 参数 ⇒ undefined（fail closed）。
    expect(createTextureMatrix(planeDefinition({ projection: 'quad', plane: undefined }))).toBeUndefined()
  })
})

describe('validateTextureDefinition', () => {
  it('accepts a well-formed plane definition', () => {
    expect(validateTextureDefinition(planeDefinition())).toEqual({ ok: true, errors: [] })
    expect(isValidTextureDefinition(planeDefinition())).toBe(true)
  })

  it('accepts a well-formed quad definition', () => {
    const result = validateTextureDefinition(planeDefinition({ projection: 'quad', plane: undefined, quad: unitQuad }))
    expect(result.ok).toBe(true)
  })

  it('reports every problem at once instead of stopping at the first', () => {
    const result = validateTextureDefinition(planeDefinition({
      layerId: '',
      opacity: 2,
      textureSize: { width: 0, height: 0 },
      bounds: { x: 0, y: 0, width: 0, height: 0 },
    }))
    expect(result.ok).toBe(false)
    const codes = result.errors.map((error) => error.code)
    expect(codes).toContain('missing-layer')
    expect(codes).toContain('invalid-opacity')
    expect(codes).toContain('invalid-texture-size')
    expect(codes).toContain('invalid-bounds')
  })

  it('rejects missing plane parameters for the plane mode', () => {
    const result = validateTextureDefinition(planeDefinition({ plane: undefined }))
    expect(result.errors.map((error) => error.code)).toContain('missing-plane')
  })

  it('rejects a degenerate quad', () => {
    const collapsed: TextureQuad = {
      topLeft: { x: 0, y: 0 },
      topRight: { x: 0, y: 0 },
      bottomRight: { x: 0, y: 0 },
      bottomLeft: { x: 0, y: 0 },
    }
    const result = validateTextureDefinition(planeDefinition({ projection: 'quad', plane: undefined, quad: collapsed }))
    expect(result.errors.map((error) => error.code)).toContain('degenerate-quad')
  })

  it('rejects a self-intersecting quad instead of rendering a flipped texture', () => {
    const bowtie: TextureQuad = {
      topLeft: { x: 0, y: 0 },
      topRight: { x: 100, y: 100 },
      bottomRight: { x: 100, y: 0 },
      bottomLeft: { x: 0, y: 100 },
    }
    const result = validateTextureDefinition(planeDefinition({ projection: 'quad', plane: undefined, quad: bowtie }))
    expect(result.errors.map((error) => error.code)).toContain('non-convex-quad')
  })

  it('rejects non-finite coordinates', () => {
    const bad: TextureQuad = {
      topLeft: { x: Number.NaN, y: 0 },
      topRight: { x: 100, y: 0 },
      bottomRight: { x: 100, y: 100 },
      bottomLeft: { x: 0, y: 100 },
    }
    const result = validateTextureDefinition(planeDefinition({ projection: 'quad', plane: undefined, quad: bad }))
    expect(result.ok).toBe(false)
  })

  it('rejects an invalid blend mode', () => {
    const result = validateTextureDefinition(planeDefinition({ blendMode: 'screen' as never }))
    expect(result.errors.map((error) => error.code)).toContain('invalid-blend-mode')
  })
})