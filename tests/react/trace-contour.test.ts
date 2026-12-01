import { describe, expect, it } from 'vitest'

import { contourToPathData, simplifyClosedPolygon, traceMaskContour } from '../../src/react/fill/trace-contour.js'

/** 构造一个 width×height 的 alpha 图，inside 返回 true 的像素为不透明。 */
function mask(width: number, height: number, inside: (x: number, y: number) => boolean): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      data[y * width + x] = inside(x, y) ? 255 : 0
    }
  }
  return data
}

describe('traceMaskContour', () => {
  it('returns nothing for an empty mask', () => {
    expect(traceMaskContour(mask(8, 8, () => false), 8, 8)).toEqual([])
  })

  it('traces a solid rectangle into four corners', () => {
    const points = traceMaskContour(mask(20, 20, (x, y) => x >= 5 && x < 15 && y >= 5 && y < 15), 20, 20)
    // 简化为矩形：四个角，不多不少。
    expect(points.length).toBe(4)
    const xs = points.map((p) => p.x)
    const ys = points.map((p) => p.y)
    expect(Math.min(...xs)).toBe(5)
    expect(Math.max(...xs)).toBe(14)
    expect(Math.min(...ys)).toBe(5)
    expect(Math.max(...ys)).toBe(14)
  })

  it('traces a circle with more than a rectangle would need', () => {
    const cx = 32
    const cy = 32
    const radius = 20
    const points = traceMaskContour(
      mask(64, 64, (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2),
      64,
      64,
    )
    // 圆的轮廓必须比四点多，但也不该保留几百个像素级点。
    expect(points.length).toBeGreaterThan(8)
    expect(points.length).toBeLessThan(120)
  })

  it('keeps every traced point on the drawn shape', () => {
    const points = traceMaskContour(mask(40, 40, (x) => x >= 10 && x < 30), 40, 40)
    expect(points.length).toBeGreaterThanOrEqual(4)
    for (const point of points) {
      expect(point.x).toBeGreaterThanOrEqual(9)
      expect(point.x).toBeLessThanOrEqual(30)
    }
  })
})

describe('simplifyClosedPolygon', () => {
  it('keeps a triangle intact', () => {
    const triangle = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 0, y: 10 },
    ]
    expect(simplifyClosedPolygon(triangle, 1)).toEqual(triangle)
  })

  it('drops collinear midpoints', () => {
    const line = [
      { x: 0, y: 0 },
      { x: 5, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ]
    const simplified = simplifyClosedPolygon(line, 0.5)
    expect(simplified.length).toBeLessThan(line.length)
  })
})

describe('contourToPathData', () => {
  it('emits a closed path', () => {
    const data = contourToPathData([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }])
    expect(data.startsWith('M0 0')).toBe(true)
    expect(data.endsWith('Z')).toBe(true)
  })

  it('applies scale and offset so points land in layer space', () => {
    const data = contourToPathData([{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 20 }], 2, 20, 20)
    expect(data).toContain('M0 0')
  })

  it('refuses degenerate input', () => {
    expect(contourToPathData([])).toBe('')
    expect(contourToPathData([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toBe('')
  })
})
