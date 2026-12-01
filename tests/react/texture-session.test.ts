/**
 * TEX-01 贴图草稿会话测试。
 *
 * 锁住"不污染主文档"这条纪律：编辑只改草稿、非法几何不写入、取消完全丢弃、
 * 失败保留草稿、基线未变才算净变化。
 */

import { describe, expect, it } from 'vitest'

import { createPlaneMatrix, type TextureDraftDefinition } from '../../src/core/index.js'
import {
  hasTextureChange,
  initialTextureSessionState,
  isTextureResultFresh,
  planeToQuad,
  textureSessionReducer,
  type TextureSessionIdentity,
  type TextureSessionState,
} from '../../src/react/texture/texture-session.js'

const IDENTITY: TextureSessionIdentity = {
  documentId: 'doc-1',
  layerId: 'layer-1',
  sourceAssetId: 'subject',
  sourceRevision: 'subject-rev',
  textureAssetId: 'texture',
  textureRevision: 'texture-rev',
  baseRevision: '3',
}

function draft(overrides: Partial<TextureDraftDefinition> = {}): TextureDraftDefinition {
  return {
    layerId: 'layer-1',
    sourceAssetId: 'subject',
    sourceRevision: 'subject-rev',
    textureAssetId: 'texture',
    textureRevision: 'texture-rev',
    textureSize: { width: 100, height: 100 },
    bounds: { x: 0, y: 0, width: 200, height: 200 },
    projection: 'plane',
    plane: { offset: { x: 0, y: 0 }, scale: { x: 2, y: 2 }, rotation: 0 },
    opacity: 1,
    blendMode: 'normal',
    baseRevision: '3',
    textureRevisionNumber: 0,
    algorithmVersion: 1,
    ...overrides,
  }
}

function editing(definition = draft()): TextureSessionState {
  return textureSessionReducer(initialTextureSessionState, { type: 'begin', identity: IDENTITY, draft: definition })
}

describe('textureSessionReducer', () => {
  it('starts idle and enters editing with a baseline', () => {
    expect(initialTextureSessionState.status).toBe('idle')
    const state = editing()
    expect(state.status).toBe('editing')
    expect(state.baseline).not.toBeNull()
    // 刚进入时没有净变化。
    expect(hasTextureChange(state)).toBe(false)
  })

  it('updates plane parameters and bumps the revision number', () => {
    const state = textureSessionReducer(editing(), {
      type: 'setPlane',
      plane: { offset: { x: 10, y: 10 }, scale: { x: 1, y: 1 }, rotation: 0.5 },
    })
    expect(state.draft!.plane).toEqual({ offset: { x: 10, y: 10 }, scale: { x: 1, y: 1 }, rotation: 0.5 })
    expect(state.draft!.textureRevisionNumber).toBe(1)
    expect(hasTextureChange(state)).toBe(true)
  })

  it('clamps opacity into 0..1 instead of accepting nonsense', () => {
    const high = textureSessionReducer(editing(), { type: 'setOpacity', opacity: 5 })
    expect(high.draft!.opacity).toBe(1)
    const low = textureSessionReducer(editing(), { type: 'setOpacity', opacity: -2 })
    expect(low.draft!.opacity).toBe(0)
    const nan = textureSessionReducer(editing(), { type: 'setOpacity', opacity: Number.NaN })
    expect(nan.draft!.opacity).toBe(0)
  })

  it('switches to quad and derives corners from the current plane', () => {
    const state = textureSessionReducer(editing(), { type: 'setProjection', projection: 'quad' })
    expect(state.draft!.projection).toBe('quad')
    const quad = state.draft!.quad!
    // 100×100 纹理按 2× 缩放、偏移 (0,0) ⇒ 200×200 的矩形。
    expect(quad.topLeft).toEqual({ x: 0, y: 0 })
    expect(quad.bottomRight).toEqual({ x: 200, y: 200 })
  })

  it('moves a single quad corner and ignores non-finite positions', () => {
    const quadState = textureSessionReducer(editing(), { type: 'setProjection', projection: 'quad' })
    const moved = textureSessionReducer(quadState, {
      type: 'moveQuadCorner',
      corner: 'topRight',
      position: { x: 180, y: 10 },
    })
    expect(moved.draft!.quad!.topRight).toEqual({ x: 180, y: 10 })

    const before = moved.draft!.textureRevisionNumber
    const rejected = textureSessionReducer(moved, {
      type: 'moveQuadCorner',
      corner: 'topRight',
      position: { x: Number.NaN, y: 0 },
    })
    expect(rejected.draft!.textureRevisionNumber).toBe(before)
  })

  it('refuses a self-intersecting quad instead of rendering a flipped texture', () => {
    const quadState = textureSessionReducer(editing(), { type: 'setProjection', projection: 'quad' })
    const before = quadState.draft!.quad
    // 把右下角拖到左上，构造蝴蝶形。
    const flipped = textureSessionReducer(quadState, {
      type: 'setQuad',
      quad: {
        topLeft: { x: 0, y: 0 },
        topRight: { x: 200, y: 200 },
        bottomRight: { x: 200, y: 0 },
        bottomLeft: { x: 0, y: 200 },
      },
    })
    // 非法几何不写入草稿。
    expect(flipped.draft!.quad).toEqual(before)
  })

  it('resets back to the entry baseline', () => {
    const moved = textureSessionReducer(editing(), { type: 'setOpacity', opacity: 0.2 })
    expect(hasTextureChange(moved)).toBe(true)
    const reset = textureSessionReducer(moved, { type: 'reset' })
    expect(reset.draft!.opacity).toBe(1)
    expect(hasTextureChange(reset)).toBe(false)
  })

  it('keeps the draft when applying fails and clears it when applied', () => {
    const moved = textureSessionReducer(editing(), { type: 'setOpacity', opacity: 0.5 })
    const applying = textureSessionReducer(moved, { type: 'beginApply' })
    expect(applying.status).toBe('applying')

    const failed = textureSessionReducer(applying, { type: 'applyFailed', noticeKey: 'texture.failed' })
    expect(failed.status).toBe('editing')
    expect(failed.draft).not.toBeNull()

    const applied = textureSessionReducer(applying, { type: 'applied' })
    expect(applied.draft).toBeNull()
  })

  it('drops everything on cancel and on a target change', () => {
    const moved = textureSessionReducer(editing(), { type: 'setOpacity', opacity: 0.5 })
    expect(textureSessionReducer(moved, { type: 'cancel' })).toEqual(initialTextureSessionState)
    expect(textureSessionReducer(moved, { type: 'targetChanged' })).toEqual(initialTextureSessionState)
  })

  it('ignores edits when there is no session', () => {
    const state = textureSessionReducer(initialTextureSessionState, { type: 'setOpacity', opacity: 0.3 })
    expect(state.draft).toBeNull()
  })
})

describe('isTextureResultFresh', () => {
  it('accepts a result matching the current draft revision', () => {
    const state = textureSessionReducer(editing(), { type: 'setOpacity', opacity: 0.5 })
    expect(isTextureResultFresh(state, {
      documentId: 'doc-1',
      layerId: 'layer-1',
      textureAssetId: 'texture',
      textureRevisionNumber: state.draft!.textureRevisionNumber,
      algorithmVersion: 1,
    })).toBe(true)
  })

  it('drops results for a superseded revision, another target, or a closed session', () => {
    const state = textureSessionReducer(editing(), { type: 'setOpacity', opacity: 0.5 })
    const base = {
      documentId: 'doc-1',
      layerId: 'layer-1',
      textureAssetId: 'texture',
      textureRevisionNumber: state.draft!.textureRevisionNumber,
      algorithmVersion: 1,
    }
    expect(isTextureResultFresh(state, { ...base, textureRevisionNumber: base.textureRevisionNumber - 1 })).toBe(false)
    expect(isTextureResultFresh(state, { ...base, documentId: 'doc-2' })).toBe(false)
    expect(isTextureResultFresh(state, { ...base, textureAssetId: 'other' })).toBe(false)
    expect(isTextureResultFresh(warpCancel(state), base)).toBe(false)
  })

  function warpCancel(state: TextureSessionState): TextureSessionState {
    return textureSessionReducer(state, { type: 'cancel' })
  }
})

describe('planeToQuad', () => {
  it('produces the four corners of the plane rectangle', () => {
    const quad = planeToQuad(draft())
    expect(quad.topLeft).toEqual({ x: 0, y: 0 })
    expect(quad.topRight).toEqual({ x: 200, y: 0 })
    expect(quad.bottomRight).toEqual({ x: 200, y: 200 })
    expect(quad.bottomLeft).toEqual({ x: 0, y: 200 })
  })

  it('treats rotation as degrees and pivots around the centre', () => {
    // `rotation` 单位是**度**（UI 与草稿一致），且绕**中心**旋转——
    // 与 core 的 `createPlaneMatrix` 同一轴心，否则外框与纹理会分离。
    const quad = planeToQuad(draft({
      plane: { offset: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 90 },
    }))
    // 100×100 绕中心转 90°：中心仍是 (50,50)，四角互换位置。
    const centreX = (quad.topLeft.x + quad.bottomRight.x) / 2
    const centreY = (quad.topLeft.y + quad.bottomRight.y) / 2
    expect(centreX).toBeCloseTo(50, 6)
    expect(centreY).toBeCloseTo(50, 6)
    // 左上角转到右上位置附近：(0,0) 绕 (50,50) 转 90° → (100,0)。
    expect(quad.topLeft.x).toBeCloseTo(100, 6)
    expect(quad.topLeft.y).toBeCloseTo(0, 6)
  })

  it('matches createPlaneMatrix for a rotated plane', () => {
    // 两条几何入口必须给出同一组角点，否则预览与最终合成会分叉。
    const definition = draft({
      plane: { offset: { x: 20, y: 10 }, scale: { x: 1.5, y: 1 }, rotation: 30 },
    })
    const quad = planeToQuad(definition)
    const matrix = createPlaneMatrix(definition)!
    // 单位方形四角经矩阵映射后应与 quad 四角一致。
    const apply = (u: number, v: number) => ({
      x: matrix.m[0]! * u + matrix.m[1]! * v + matrix.m[2]!,
      y: matrix.m[3]! * u + matrix.m[4]! * v + matrix.m[5]!,
    })
    const expected = [apply(0, 0), apply(1, 0), apply(1, 1), apply(0, 1)]
    const actual = [quad.topLeft, quad.topRight, quad.bottomRight, quad.bottomLeft]
    for (let index = 0; index < 4; index += 1) {
      expect(actual[index]!.x).toBeCloseTo(expected[index]!.x, 6)
      expect(actual[index]!.y).toBeCloseTo(expected[index]!.y, 6)
    }
  })
})

describe('setMaskAsset', () => {
  it('attaches an occlusion mask to the draft', () => {
    const state = textureSessionReducer(editing(), { type: 'setMaskAsset', maskAssetId: 'mask-1' })
    expect(state.draft!.maskAssetId).toBe('mask-1')
    // 设置遮挡是一次真实的参数变化。
    expect(hasTextureChange(state)).toBe(true)
  })

  it('clears the mask when passed undefined', () => {
    const withMask = textureSessionReducer(editing(), { type: 'setMaskAsset', maskAssetId: 'mask-1' })
    const cleared = textureSessionReducer(withMask, { type: 'setMaskAsset', maskAssetId: undefined })
    expect(cleared.draft!.maskAssetId).toBeUndefined()
    // 回到基线 ⇒ 无净变化。
    expect(hasTextureChange(cleared)).toBe(false)
  })

  it('is ignored outside an editing session', () => {
    const state = textureSessionReducer(initialTextureSessionState, { type: 'setMaskAsset', maskAssetId: 'mask-1' })
    expect(state.draft).toBeNull()
  })
})

describe('mesh projection (E7.2)', () => {
  const QUAD = {
    topLeft: { x: 0, y: 0 },
    topRight: { x: 200, y: 0 },
    bottomRight: { x: 200, y: 100 },
    bottomLeft: { x: 0, y: 100 },
  }

  it('switching to mesh derives a grid from the current quad', () => {
    // 切换必须保持形状：用户不应看到纹理突然变形。
    const state = textureSessionReducer(editing(draft({ quad: QUAD })), { type: 'setProjection', projection: 'mesh' })
    expect(state.draft!.projection).toBe('mesh')
    const mesh = state.draft!.mesh!
    expect(mesh.columns).toBe(3)
    expect(mesh.rows).toBe(3)
    expect(mesh.points).toHaveLength(9)
    // 四角应精确落在原四角上。
    expect(mesh.points[0]).toEqual({ x: 0, y: 0 })
    expect(mesh.points[2]).toEqual({ x: 200, y: 0 })
    expect(mesh.points[8]).toEqual({ x: 200, y: 100 })
  })

  it('moves a single vertex without touching the others', () => {
    const base = textureSessionReducer(editing(draft({ quad: QUAD })), { type: 'setProjection', projection: 'mesh' })
    const moved = textureSessionReducer(base, { type: 'moveMeshPoint', index: 4, position: { x: 100, y: 10 } })
    expect(moved.draft!.mesh!.points[4]).toEqual({ x: 100, y: 10 })
    // 其它顶点保持原位。
    expect(moved.draft!.mesh!.points[0]).toEqual({ x: 0, y: 0 })
    expect(moved.draft!.mesh!.points[8]).toEqual({ x: 200, y: 100 })
  })

  it('ignores an out-of-range vertex index', () => {
    const base = textureSessionReducer(editing(draft({ quad: QUAD })), { type: 'setProjection', projection: 'mesh' })
    const moved = textureSessionReducer(base, { type: 'moveMeshPoint', index: 99, position: { x: 1, y: 1 } })
    expect(moved.draft!.mesh).toEqual(base.draft!.mesh)
  })

  it('resamples when the grid density changes, keeping the shape', () => {
    const base = textureSessionReducer(editing(draft({ quad: QUAD })), { type: 'setProjection', projection: 'mesh' })
    const denser = textureSessionReducer(base, { type: 'setMeshGridSize', columns: 5, rows: 5 })
    expect(denser.draft!.mesh!.columns).toBe(5)
    expect(denser.draft!.mesh!.points).toHaveLength(25)
    // 角点仍与原来一致（形状没有因为重采样而漂移）。
    expect(denser.draft!.mesh!.points[0]!.x).toBeCloseTo(0, 6)
    expect(denser.draft!.mesh!.points[24]!.x).toBeCloseTo(200, 6)
  })

  it('refuses a grid density outside the supported range', () => {
    const base = textureSessionReducer(editing(draft({ quad: QUAD })), { type: 'setProjection', projection: 'mesh' })
    const tooSmall = textureSessionReducer(base, { type: 'setMeshGridSize', columns: 1, rows: 3 })
    expect(tooSmall.draft!.mesh).toEqual(base.draft!.mesh)
  })
})
