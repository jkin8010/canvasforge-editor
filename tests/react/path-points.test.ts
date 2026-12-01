import { describe, expect, it } from 'vitest'

import { buildPathData, parsePathPoints, pointsBounds, toLocalPoints } from '../../src/react/path/path-points.js'

describe('parsePathPoints', () => {
  it('reads a polyline it wrote itself', () => {
    expect(parsePathPoints('M0 0 L10 0 L10 10 Z')).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ])
  })

  it('handles comma separators and decimals', () => {
    expect(parsePathPoints('M1.5,2.5 L3.25 4 Z')).toEqual([
      { x: 1.5, y: 2.5 },
      { x: 3.25, y: 4 },
    ])
  })

  it('returns nothing for empty or missing data', () => {
    expect(parsePathPoints(undefined)).toEqual([])
    expect(parsePathPoints('')).toEqual([])
  })

  it('refuses curves rather than guessing at them', () => {
    expect(parsePathPoints('M0 0 C10 10 20 20 30 30 Z')).toEqual([])
  })

  it('rejects non-numeric coordinates', () => {
    expect(parsePathPoints('M0 0 Lfoo bar Z')).toEqual([])
  })
})

describe('buildPathData', () => {
  it('round-trips with the parser', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 20, y: 5 },
      { x: 12, y: 30 },
    ]
    expect(parsePathPoints(buildPathData(points))).toEqual(points)
  })

  it('needs three points to make a shape', () => {
    expect(buildPathData([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toBe('')
  })
})

describe('pointsBounds', () => {
  it('measures the point cloud', () => {
    expect(pointsBounds([{ x: 5, y: 7 }, { x: 25, y: 17 }])).toEqual({ x: 5, y: 7, width: 20, height: 10 })
  })

  it('never returns a zero area box', () => {
    expect(pointsBounds([{ x: 3, y: 3 }])).toEqual({ x: 3, y: 3, width: 1, height: 1 })
  })
})

describe('toLocalPoints', () => {
  it('shifts points into layer space', () => {
    expect(toLocalPoints([{ x: 10, y: 20 }, { x: 30, y: 40 }], { x: 10, y: 20 })).toEqual([
      { x: 0, y: 0 },
      { x: 20, y: 20 },
    ])
  })
})
