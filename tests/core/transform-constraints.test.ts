import { describe, expect, it } from 'vitest'
import {
  clampSkew,
  clampScale,
  constrainTransform,
  finiteAngle,
  MAX_LAYER_SCALE,
  MAX_SKEW_DEGREES,
  MIN_LAYER_SCALE,
} from '../../src/core/document/index.js'

describe('transform constraints', () => {
  it('snaps the nearest object anchor to the document grid', () => {
    const result = constrainTransform({
      x: 96,
      y: 204,
      width: 40,
      height: 20,
      scaleX: 1,
      scaleY: 1,
      canvasWidth: 500,
      canvasHeight: 400,
      snapDistance: 5,
    })

    expect(result.x).toBe(100)
    expect(result.y).toBe(200)
  })

  it('snaps to canvas edges, center lines, and matching guides', () => {
    const result = constrainTransform({
      x: 242,
      y: 199,
      width: 20,
      height: 20,
      scaleX: 1,
      scaleY: 1,
      canvasWidth: 500,
      canvasHeight: 400,
      guides: [
        { id: 'vertical-guide', orientation: 'vertical', position: 300 },
        { id: 'horizontal-guide', orientation: 'horizontal', position: 220 },
      ],
      gridSize: 0,
      snapDistance: 10,
    })

    // The grid is disabled here. The nearest canvas center and guide targets
    // are reached by the object's center and bottom anchors respectively.
    expect(result.x).toBe(240)
    expect(result.y).toBe(200)
  })

  it('keeps negative scale direction while clamping invalid magnitudes', () => {
    expect(clampScale(Number.NaN)).toBe(1)
    expect(clampScale(0)).toBe(MIN_LAYER_SCALE)
    expect(clampScale(-200)).toBe(-MAX_LAYER_SCALE)

    const result = constrainTransform({
      x: Number.NaN,
      y: Number.POSITIVE_INFINITY,
      width: 100,
      height: 100,
      scaleX: Number.NaN,
      scaleY: -200,
      canvasWidth: 500,
      canvasHeight: 400,
      gridSize: 0,
    })

    expect(result.scaleX).toBe(1)
    expect(result.scaleY).toBe(-MAX_LAYER_SCALE)
    expect(Number.isFinite(result.x)).toBe(true)
    expect(Number.isFinite(result.y)).toBe(true)
  })

  it('does not use a guide with the opposite orientation', () => {
    const result = constrainTransform({
      x: 91,
      y: 91,
      width: 20,
      height: 20,
      scaleX: 1,
      scaleY: 1,
      canvasWidth: 500,
      canvasHeight: 400,
      guides: [{ id: 'horizontal-guide', orientation: 'horizontal', position: 100 }],
      gridSize: 0,
      snapDistance: 5,
    })

    expect(result.x).toBe(91)
    expect(result.y).toBe(90)
  })

  it('can preserve a group transform without snapping each child independently', () => {
    const result = constrainTransform({
      x: 96,
      y: 204,
      width: 40,
      height: 20,
      scaleX: 1,
      scaleY: 1,
      canvasWidth: 500,
      canvasHeight: 400,
      snap: false,
    })

    expect(result.x).toBe(96)
    expect(result.y).toBe(204)
  })

  it('snaps a multi-selection using the union bounds', () => {
    const result = constrainTransform({
      x: 96,
      y: 204,
      width: 500,
      height: 120,
      scaleX: 1,
      scaleY: 1,
      canvasWidth: 1200,
      canvasHeight: 800,
      snapDistance: 5,
    })

    expect(result.x).toBe(100)
    expect(result.y).toBe(200)
  })

  it('keeps rotation finite and skew away from the singular boundary', () => {
    expect(finiteAngle(Number.NaN, 15)).toBe(15)
    expect(finiteAngle(450, 15)).toBe(450)
    expect(clampSkew(Number.NaN)).toBe(0)
    expect(clampSkew(120)).toBe(MAX_SKEW_DEGREES)
    expect(clampSkew(-120)).toBe(-MAX_SKEW_DEGREES)
  })
})
