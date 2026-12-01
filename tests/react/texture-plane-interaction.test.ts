/**
 * 平面模式的直接操作几何（平移 / 缩放 / 旋转）。
 *
 * 这些函数只改 `plane` 参数，必须保证：
 * - 平移不改变形状（scale/rotation 不变）；
 * - 缩放保持**对角锚点**不动（否则整个平面会漂移）；
 * - 旋转归一化在 (-180, 180]，避免数值无限增大。
 */

import { describe, expect, it } from 'vitest'

import {
  normalizeRotation,
  planeCorners,
  planeRotationHandle,
  rotatePlaneToPointer,
  scalePlaneFromCorner,
  translatePlane,
} from '../../src/react/texture/texture-plane-interaction.js'

const TEXTURE = { width: 96, height: 96 }
const PLANE = {
  offset: { x: 10, y: 20 },
  scale: { x: 1.5, y: 1.5 },
  rotation: 0,
}

describe('translatePlane', () => {
  it('moves the offset without touching shape', () => {
    const next = translatePlane(PLANE, { x: 30, y: -5 })
    expect(next.offset).toEqual({ x: 40, y: 15 })
    expect(next.scale).toEqual(PLANE.scale)
    expect(next.rotation).toBe(PLANE.rotation)
  })
})

describe('scalePlaneFromCorner', () => {
  it('keeps the opposite corner fixed when dragging topLeft', () => {
    // 拖左上角：右下角是锚点，必须不动。
    const cornersBefore = planeCorners(PLANE, TEXTURE.width, TEXTURE.height)
    const pointer = { x: 0, y: 0 }
    const next = scalePlaneFromCorner({ plane: PLANE, textureSize: TEXTURE, corner: 'topLeft', pointer })
    const cornersAfter = planeCorners(next, TEXTURE.width, TEXTURE.height)
    // offset 就是左上角，锚点（右下）位置不变。
    expect(cornersAfter.bottomRight.x).toBeCloseTo(cornersBefore.bottomRight.x, 6)
    expect(cornersAfter.bottomRight.y).toBeCloseTo(cornersBefore.bottomRight.y, 6)
    // 左上角应移动到指针处。
    expect(cornersAfter.topLeft.x).toBeCloseTo(pointer.x, 6)
    expect(cornersAfter.topLeft.y).toBeCloseTo(pointer.y, 6)
  })

  it('keeps the topLeft anchored when dragging bottomRight', () => {
    const cornersBefore = planeCorners(PLANE, TEXTURE.width, TEXTURE.height)
    const pointer = { x: 300, y: 300 }
    const next = scalePlaneFromCorner({ plane: PLANE, textureSize: TEXTURE, corner: 'bottomRight', pointer })
    const cornersAfter = planeCorners(next, TEXTURE.width, TEXTURE.height)
    expect(cornersAfter.topLeft.x).toBeCloseTo(cornersBefore.topLeft.x, 6)
    expect(cornersAfter.topLeft.y).toBeCloseTo(cornersBefore.topLeft.y, 6)
    expect(cornersAfter.bottomRight.x).toBeCloseTo(pointer.x, 6)
    expect(cornersAfter.bottomRight.y).toBeCloseTo(pointer.y, 6)
  })

  it('never collapses to a zero-size plane', () => {
    // 拖到 anchor 上会算出 0 尺寸；矩阵不可逆，必须保底。
    const next = scalePlaneFromCorner({ plane: PLANE, textureSize: TEXTURE, corner: 'topLeft', pointer: { x: 154, y: 164 } })
    expect(next.scale.x).toBeGreaterThan(0)
    expect(next.scale.y).toBeGreaterThan(0)
  })
})

describe('rotatePlaneToPointer', () => {
  it('maps a pointer directly above the centre to 0 degrees', () => {
    // 平面中心在 (10+72, 20+72) = (82, 92)；正上方应得 0°。
    const next = rotatePlaneToPointer({ plane: PLANE, textureSize: TEXTURE, pointer: { x: 82, y: 0 } })
    expect(next.rotation).toBeCloseTo(0, 6)
  })

  it('maps a pointer to the right of the centre to 90 degrees', () => {
    const next = rotatePlaneToPointer({ plane: PLANE, textureSize: TEXTURE, pointer: { x: 500, y: 92 } })
    expect(next.rotation).toBeCloseTo(90, 6)
  })
})

describe('normalizeRotation', () => {
  it('wraps into (-180, 180]', () => {
    expect(normalizeRotation(0)).toBe(0)
    expect(normalizeRotation(370)).toBe(10)
    expect(normalizeRotation(-370)).toBe(-10)
    expect(normalizeRotation(180)).toBe(180)
  })
})

describe('planeRotationHandle', () => {
  it('sits above the top edge midpoint', () => {
    const corners = planeCorners(PLANE, TEXTURE.width, TEXTURE.height)
    const handle = planeRotationHandle(PLANE, TEXTURE.width, TEXTURE.height, 24)
    const midX = (corners.topLeft.x + corners.topRight.x) / 2
    const midY = (corners.topLeft.y + corners.topRight.y) / 2
    expect(handle.x).toBeCloseTo(midX, 6)
    // 在顶边上方（y 更小）。
    expect(handle.y).toBeCloseTo(midY - 24, 6)
  })
})
