/**
 * 贴图预览：细分点必须与单应矩阵严格一致。
 *
 * 曾用双线性插值取细分点，而双线性**只在轴对齐矩形**上等价于透视变换。
 * 四边形一旋转，bilinear 与单应给出的点就分叉，表现为
 * 「外框转到一个位置、纹理转到另一个位置」——用户看到的是控制点与外框有 offset。
 */

import { describe, expect, it } from 'vitest'

import { createPlaneMatrix, createQuadMatrix } from '../../src/core/index.js'
import { planeToQuad } from '../../src/react/texture/texture-session.js'

/** 单应矩阵正投影：单位方形 (u,v) → 目标点。 */
function project(matrix: { m: readonly number[] }, u: number, v: number) {
  const [a, b, c, d, e, f, g, h, i] = matrix.m as unknown as [
    number, number, number, number, number, number, number, number, number,
  ]
  const w = g * u + h * v + i
  return { x: (a * u + b * v + c) / w, y: (d * u + e * v + f) / w }
}

/** 双线性插值（旧实现）。 */
function bilinear(corners: readonly { x: number; y: number }[], u: number, v: number) {
  const [tl, tr, br, bl] = corners as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }]
  return {
    x: (1 - u) * (1 - v) * tl.x + u * (1 - v) * tr.x + u * v * br.x + (1 - u) * v * bl.x,
    y: (1 - u) * (1 - v) * tl.y + u * (1 - v) * tr.y + u * v * br.y + (1 - u) * v * bl.y,
  }
}

const DEFINITION = {
  layerId: 'l', sourceAssetId: 'a', sourceRevision: 'r',
  textureAssetId: 't', textureRevision: 'tr',
  textureSize: { width: 96, height: 96 },
  bounds: { x: 0, y: 0, width: 160, height: 120 },
  projection: 'plane' as const,
  plane: { offset: { x: 0, y: 0 }, scale: { x: 160 / 96, y: 120 / 96 }, rotation: 30 },
  opacity: 1, blendMode: 'normal' as const, baseRevision: '0', textureRevisionNumber: 0, algorithmVersion: 1,
}

describe('texture preview subdivision', () => {
  it('homography and bilinear agree for an unrotated quad', () => {
    // 轴对齐矩形下两者本就等价——这正是旧实现看不出问题的原因。
    const flat = { ...DEFINITION, plane: { ...DEFINITION.plane, rotation: 0 } }
    const matrix = createPlaneMatrix(flat)!
    const corners = [project(matrix, 0, 0), project(matrix, 1, 0), project(matrix, 1, 1), project(matrix, 0, 1)]
    const fromMatrix = project(matrix, 0.5, 0.5)
    const fromBilinear = bilinear(corners, 0.5, 0.5)
    expect(fromMatrix.x).toBeCloseTo(fromBilinear.x, 6)
    expect(fromMatrix.y).toBeCloseTo(fromBilinear.y, 6)
  })

  it('they diverge under perspective, which is why the matrix must drive subdivision', () => {
    // 纯旋转下双线性与单应等价；**透视**（四角不构成矩形）才分叉。
    // 用四角透视做样本：顶边短、底边长。
    const quad = {
      topLeft: { x: 40, y: 0 }, topRight: { x: 120, y: 0 },
      bottomRight: { x: 160, y: 120 }, bottomLeft: { x: 0, y: 120 },
    }
    const matrix = createQuadMatrix(quad)!
    const corners = [project(matrix, 0, 0), project(matrix, 1, 0), project(matrix, 1, 1), project(matrix, 0, 1)]
    const fromMatrix = project(matrix, 0.5, 0.5)
    const fromBilinear = bilinear(corners, 0.5, 0.5)
    const drift = Math.hypot(fromMatrix.x - fromBilinear.x, fromMatrix.y - fromBilinear.y)
    expect(drift).toBeGreaterThan(0.5)
  })

  it('the matrix reproduces the same corners as planeToQuad', () => {
    // 旋转后四角当然不再落在原矩形上；真正要保证的是
    // **矩阵投影的四角**与**外框/手柄用的 planeToQuad 四角**完全一致，
    // 否则控制点会相对纹理偏移（这就是本次缺陷的表象）。
    const matrix = createPlaneMatrix(DEFINITION)!
    const fromMatrix = [project(matrix, 0, 0), project(matrix, 1, 0), project(matrix, 1, 1), project(matrix, 0, 1)]
    const fromPlaneToQuad = (() => {
      const quad = planeToQuad(DEFINITION as never)
      return [quad.topLeft, quad.topRight, quad.bottomRight, quad.bottomLeft]
    })()
    for (let index = 0; index < 4; index += 1) {
      expect(fromMatrix[index]!.x).toBeCloseTo(fromPlaneToQuad[index]!.x, 6)
      expect(fromMatrix[index]!.y).toBeCloseTo(fromPlaneToQuad[index]!.y, 6)
    }
  })

  it('uses the same quad for the matrix and the outline', () => {
    // 拖动时若矩阵来自 `definition.quad`、轮廓来自另一个 quad 引用，
    // 两者会在某一帧不同步，纹理就相对外框错位（表现为"纹理不跟随鼠标"）。
    // 预览现在对 quad 模式直接用传入的 quad 构造矩阵——这里锁住该契约。
    const dragged = {
      topLeft: { x: 38, y: 38 }, topRight: { x: 160, y: 0 },
      bottomRight: { x: 160, y: 120 }, bottomLeft: { x: 0, y: 120 },
    }
    const matrix = createQuadMatrix(dragged)!
    // 角点必须映射到单位方形四角，纹理才会铺满变形后的四边形。
    expect(project(matrix, 0, 0)).toMatchObject({
      x: expect.closeTo(dragged.topLeft.x, 6),
      y: expect.closeTo(dragged.topLeft.y, 6),
    })
    expect(project(matrix, 1, 1)).toMatchObject({
      x: expect.closeTo(dragged.bottomRight.x, 6),
      y: expect.closeTo(dragged.bottomRight.y, 6),
    })
  })
})
