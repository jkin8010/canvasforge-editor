import { describe, expect, it } from 'vitest'

import { buildMagneticEdgeMap, magneticDraftPoints, MAGNETIC_MIN_STRENGTH, MAGNETIC_RADIUS, snapMagneticPoint } from '../../src/react/selection/selection-magnetic.js'
import type { RgbaImage } from '../../src/react/selection/selection-wand.js'

function image(width: number, height: number, paint: (x: number, y: number) => [number, number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4
      const [r, g, b, a] = paint(x, y)
      data[offset] = r; data[offset + 1] = g; data[offset + 2] = b; data[offset + 3] = a
    }
  }
  return { width, height, data }
}

function strengthAt(edgeMap: ReturnType<typeof buildMagneticEdgeMap>, x: number, y: number): number {
  return edgeMap.strength[y * edgeMap.width + x]!
}

describe('magnetic edge map', () => {
  it('finds Sobel edges at a black/white step and ignores transparent pixels', () => {
    const edgeMap = buildMagneticEdgeMap(image(16, 8, (x) => x < 8 ? [0, 0, 0, 255] : [255, 255, 255, 255]))
    expect(strengthAt(edgeMap, 8, 4)).toBeGreaterThanOrEqual(200)
    expect(strengthAt(edgeMap, 2, 4)).toBe(0)
    expect(strengthAt(edgeMap, 14, 4)).toBe(0)
    expect(edgeMap.width).toBe(16)

    const transparent = buildMagneticEdgeMap(image(16, 8, (x) => [x < 8 ? 0 : 255, x < 8 ? 0 : 255, x < 8 ? 0 : 255, x < 8 ? 0 : 255]))
    // 透明区域自身强度为 0；不透明一侧的边界梯度仍可被吸附。
    for (let x = 0; x < 8; x += 1) expect(strengthAt(transparent, x, 4)).toBe(0)
    expect(strengthAt(transparent, 8, 4)).toBeGreaterThan(0)
  })

  it('is safe for tiny/empty images and matching dimensions', () => {
    const tiny = buildMagneticEdgeMap({ width: 2, height: 2, data: new Uint8ClampedArray(16) })
    expect(tiny.strength.length).toBe(4)
    const empty = buildMagneticEdgeMap({ width: 0, height: 0, data: new Uint8ClampedArray(0) })
    expect(empty.strength.length).toBe(0)
  })
})

describe('snap magnetic point', () => {
  const edgeMap = buildMagneticEdgeMap(image(32, 32, (x) => x < 16 ? [0, 0, 0, 255] : [255, 255, 255, 255]))

  it('snaps within the default radius and keeps far points untouched', () => {
    const snapped = snapMagneticPoint(edgeMap, { x: 16 + 6, y: 16 })
    expect(snapped).toEqual({ x: 16, y: 16 })
    expect(snapMagneticPoint(edgeMap, { x: 16 + MAGNETIC_RADIUS + 2, y: 16 })).toEqual({ x: 16 + MAGNETIC_RADIUS + 2, y: 16 })
    expect(snapMagneticPoint(edgeMap, { x: -1, y: 5 })).toEqual({ x: -1, y: 5 })
    expect(snapMagneticPoint(edgeMap, { x: 5, y: 5 }, { radius: 0, minStrength: 255 })).toEqual({ x: 5, y: 5 })
  })

  it('is deterministic and respects minStrength', () => {
    const first = snapMagneticPoint(edgeMap, { x: 16.4 + 4, y: 11.6 + 3 })
    const second = snapMagneticPoint(edgeMap, { x: 16.4 + 4, y: 11.6 + 3 })
    expect(first).toEqual(second)
    expect(snapMagneticPoint(edgeMap, { x: 16 + 4, y: 16 }, { minStrength: 256 })).toEqual({ x: 16 + 4, y: 16 })
    expect(MAGNETIC_MIN_STRENGTH).toBeGreaterThan(0)
  })

  it('reuses freehand distance/smoothing for magnetic drafts', () => {
    const points = magneticDraftPoints([], { x: 29, y: 16 }, edgeMap)
    expect(points).toEqual([{ x: 29, y: 16 }])
    const next = magneticDraftPoints(points, { x: 14, y: 16 }, edgeMap)
    expect(next.length).toBe(2)
    expect(next[1]!.x).toBeGreaterThanOrEqual(15)
    const duplicate = magneticDraftPoints(next, { x: 15, y: 16 }, edgeMap)
    expect(duplicate).toBe(next)
  })
})
