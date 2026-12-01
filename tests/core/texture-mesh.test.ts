/**
 * E7.2：二维网格投影的几何与校验。
 *
 * 网格是曲面贴图的唯一正确表达：平面/四角只能描述"平面到平面"的单应映射，
 * 楼梯、圆柱、布料褶皱必须逐单元双线性。
 */

import { describe, expect, it } from 'vitest'

import {
  TEXTURE_MESH_MAX_COLUMNS,
  TEXTURE_MESH_MIN_COLUMNS,
  createTextureMatrix,
  meshArea,
  sampleTextureMesh,
  validateTextureDefinition,
  type TextureDraftDefinition,
  type TextureMeshTransform,
} from '../../src/core/index.js'

function flatMesh(columns: number, rows: number, width: number, height: number): TextureMeshTransform {
  const points = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      points.push({
        x: (column / (columns - 1)) * width,
        y: (row / (rows - 1)) * height,
      })
    }
  }
  return { columns, rows, points }
}

function definition(mesh?: TextureMeshTransform): TextureDraftDefinition {
  return {
    layerId: 'layer-1',
    sourceAssetId: 'subject',
    sourceRevision: 'r1',
    textureAssetId: 'texture',
    textureRevision: 't1',
    textureSize: { width: 100, height: 100 },
    bounds: { x: 0, y: 0, width: 200, height: 100 },
    projection: 'mesh',
    ...(mesh ? { mesh } : {}),
    opacity: 1,
    blendMode: 'normal',
    baseRevision: '0',
    textureRevisionNumber: 0,
    algorithmVersion: 1,
  }
}

describe('mesh validation', () => {
  it('accepts a well-formed mesh', () => {
    expect(validateTextureDefinition(definition(flatMesh(3, 3, 200, 100))).ok).toBe(true)
  })

  it('rejects a missing mesh in mesh mode', () => {
    const result = validateTextureDefinition(definition(undefined))
    expect(result.ok).toBe(false)
    expect(result.errors.some((error) => error.code === 'missing-mesh')).toBe(true)
  })

  it('rejects a vertex count that disagrees with the grid', () => {
    // 缺顶点会让采样越界或静默缺角，必须在提交前拒绝。
    const mesh = { columns: 3, rows: 3, points: flatMesh(2, 2, 200, 100).points }
    const result = validateTextureDefinition(definition(mesh))
    expect(result.ok).toBe(false)
    expect(result.errors.some((error) => error.code === 'invalid-grid')).toBe(true)
  })

  it('rejects grid sizes outside the supported range', () => {
    const tooSmall = validateTextureDefinition(definition(flatMesh(1, 3, 200, 100)))
    expect(tooSmall.ok).toBe(false)
    const tooLarge = validateTextureDefinition(definition(flatMesh(TEXTURE_MESH_MAX_COLUMNS + 1, 3, 200, 100)))
    expect(tooLarge.ok).toBe(false)
  })

  it('accepts the minimum grid size', () => {
    const result = validateTextureDefinition(definition(flatMesh(TEXTURE_MESH_MIN_COLUMNS, 2, 200, 100)))
    expect(result.errors, JSON.stringify(result.errors)).toEqual([])
    expect(result.ok).toBe(true)
  })

  it('rejects a collapsed mesh', () => {
    const mesh = flatMesh(3, 3, 200, 100)
    const collapsed = { ...mesh, points: mesh.points.map(() => ({ x: 50, y: 50 })) }
    expect(validateTextureDefinition(definition(collapsed)).ok).toBe(false)
  })
})

describe('mesh area', () => {
  it('sums the cell areas', () => {
    expect(meshArea(flatMesh(3, 3, 200, 100))).toBeCloseTo(200 * 100, 6)
  })
})

describe('sampleTextureMesh', () => {
  it('maps a flat mesh linearly', () => {
    const mesh = flatMesh(3, 3, 200, 100)
    expect(sampleTextureMesh(mesh, 0, 0)).toMatchObject({ u: expect.closeTo(0, 6), v: expect.closeTo(0, 6) })
    expect(sampleTextureMesh(mesh, 200, 100)).toMatchObject({ u: expect.closeTo(1, 6), v: expect.closeTo(1, 6) })
    expect(sampleTextureMesh(mesh, 100, 50)).toMatchObject({ u: expect.closeTo(0.5, 6), v: expect.closeTo(0.5, 6) })
  })

  it('resolves interior points of a warped cell', () => {
    // 中间一行上移，形成曲面；落在被抬起单元内的点仍要能解出坐标。
    const flat = flatMesh(3, 3, 200, 100)
    const points = [...flat.points]
    points[3] = { x: 0, y: 10 }
    points[4] = { x: 100, y: 10 }
    points[5] = { x: 200, y: 10 }
    const solved = sampleTextureMesh({ ...flat, points }, 100, 30)
    expect(solved).toBeDefined()
    expect(solved!.u).toBeGreaterThan(0.4)
    expect(solved!.u).toBeLessThan(0.6)
  })

  it('returns undefined outside the mesh instead of a bogus coordinate', () => {
    // 网格外的像素必须保持原样，不能映射到某个乱坐标。
    expect(sampleTextureMesh(flatMesh(3, 3, 200, 100), -50, -50)).toBeUndefined()
    expect(sampleTextureMesh(flatMesh(3, 3, 200, 100), 500, 500)).toBeUndefined()
  })
})

describe('createTextureMatrix', () => {
  it('returns no single homography for a mesh', () => {
    // 网格逐单元映射，无法用单个 3×3 单应表达；伪造一个近似矩阵会让预览与合成分叉。
    expect(createTextureMatrix(definition(flatMesh(3, 3, 200, 100)))).toBeUndefined()
  })
})
