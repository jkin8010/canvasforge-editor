import { describe, expect, it } from 'vitest'
import {
  calculateAlignmentGuides,
  unionAlignmentBounds,
} from '../../src/core/document/index.js'

describe('alignment guides', () => {
  it('finds the nearest shared edge or center on each axis', () => {
    const guides = calculateAlignmentGuides(
      { x: 94, y: 198, width: 40, height: 30 },
      [{ x: 100, y: 220, width: 80, height: 40 }],
      8,
    )

    expect(guides).toEqual([
      { axis: 'vertical', position: 100, start: 174, end: 284 },
      { axis: 'horizontal', position: 220, start: 70, end: 204 },
    ])
  })

  it('ignores distant references and returns the union for multi-selection', () => {
    expect(calculateAlignmentGuides(
      { x: 0, y: 0, width: 20, height: 20 },
      [{ x: 100, y: 100, width: 20, height: 20 }],
      8,
    )).toEqual([])

    expect(unionAlignmentBounds([
      { x: 20, y: 30, width: 40, height: 20 },
      { x: 10, y: 60, width: 25, height: 50 },
    ])).toEqual({ x: 10, y: 30, width: 50, height: 80 })
  })
})
