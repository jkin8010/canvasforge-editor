import { describe, expect, it } from 'vitest'

import {
  linearToSrgb,
  linearToSrgb16,
  linearToSrgb8,
  reinhardToneMap,
  reinhardToneMapExposed,
  srgb16ToLinear,
  srgb8ToLinear,
  srgbToLinear,
} from '../../src/core/color/transfer.js'

describe('sRGB transfer functions', () => {
  it('maps the endpoints exactly', () => {
    expect(srgbToLinear(0)).toBe(0)
    expect(srgbToLinear(1)).toBeCloseTo(1, 10)
    expect(linearToSrgb(0)).toBe(0)
    expect(linearToSrgb(1)).toBeCloseTo(1, 10)
  })

  it('uses the piecewise curve, not gamma 2.2', () => {
    // 0.5 的线性值约 0.2140；gamma 2.2 近似会给出 0.2176
    expect(srgbToLinear(0.5)).toBeCloseTo(0.2140, 3)
    expect(Math.abs(srgbToLinear(0.5) - Math.pow(0.5, 2.2))).toBeGreaterThan(0.003)
  })

  it('round-trips within 8-bit precision', () => {
    for (const v of [0, 1, 17, 64, 128, 200, 254, 255]) {
      expect(linearToSrgb8(srgb8ToLinear(v))).toBe(v)
    }
  })

  it('round-trips within 16-bit precision', () => {
    for (const v of [0, 1, 257, 32768, 65535]) {
      expect(Math.abs(linearToSrgb16(srgb16ToLinear(v)) - v)).toBeLessThanOrEqual(1)
    }
  })

  it('is monotonic', () => {
    let previous = -1
    for (let i = 0; i <= 255; i += 1) {
      const linear = srgb8ToLinear(i)
      expect(linear).toBeGreaterThanOrEqual(previous)
      previous = linear
    }
  })

  it('clamps out-of-range input', () => {
    expect(srgbToLinear(-1)).toBe(0)
    expect(srgbToLinear(2)).toBe(1)
    expect(linearToSrgb8(-1)).toBe(0)
    expect(linearToSrgb8(5)).toBe(255)
  })
})

describe('tone mapping', () => {
  it('keeps 0 at 0 and compresses below 1', () => {
    expect(reinhardToneMap(0)).toBe(0)
    expect(reinhardToneMap(1)).toBeCloseTo(0.5, 6)
    expect(reinhardToneMap(10)).toBeLessThan(1)
  })

  it('is monotonic', () => {
    let previous = -1
    for (const l of [0, 0.1, 0.5, 1, 2, 10, 100]) {
      const mapped = reinhardToneMap(l)
      expect(mapped).toBeGreaterThan(previous)
      previous = mapped
    }
  })

  it('exposure shifts the curve', () => {
    expect(reinhardToneMapExposed(0.5, 1)).toBeGreaterThan(reinhardToneMap(0.5))
    expect(reinhardToneMapExposed(0.5, -1)).toBeLessThan(reinhardToneMap(0.5))
    expect(reinhardToneMapExposed(0.5, 0)).toBeCloseTo(reinhardToneMap(0.5), 10)
  })
})
