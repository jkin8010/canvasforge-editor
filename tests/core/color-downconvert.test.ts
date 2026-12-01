import { describe, expect, it } from 'vitest'

import { downconvertPng16 } from '../../src/core/color/downconvert.js'
import type { Png16Image } from '../../src/processor/png16.js'

function imageOf(channels: 3 | 4, samples: number[], width = 1, height = 1): Png16Image {
  return { width, height, channels, bitDepth: 16, samples: Uint16Array.from(samples) }
}

describe('downconvertPng16 quantize path', () => {
  it('maps the endpoints exactly', () => {
    const result = downconvertPng16(imageOf(3, [0, 0, 0]), {})
    expect(Array.from(result.rgba8)).toEqual([0, 0, 0, 255])

    const white = downconvertPng16(imageOf(3, [65535, 65535, 65535]), {})
    expect(Array.from(white.rgba8)).toEqual([255, 255, 255, 255])
  })

  it('scales 16-bit midtones linearly without an extra transfer round trip', () => {
    // 32768 / 65535 * 255 ≈ 127.5 → 128
    const result = downconvertPng16(imageOf(3, [32768, 32768, 32768]), {})
    expect(result.rgba8[0] ?? -1).toBe(128)
  })

  it('appends opaque alpha for RGB input', () => {
    const result = downconvertPng16(imageOf(3, [1000, 2000, 3000]), {})
    expect(result.rgba8[3] ?? -1).toBe(255)
  })

  it('keeps RGBA alpha untouched by tone mapping', () => {
    const result = downconvertPng16(imageOf(4, [65535, 65535, 65535, 32768]), { toneMap: 'reinhard' })
    expect(result.rgba8[3] ?? -1).toBe(128)
    expect(result.rgba8[0] ?? 255).toBeLessThan(255)
  })

  it('records the quantize path by default', () => {
    const result = downconvertPng16(imageOf(3, [1, 2, 3]), {})
    expect(result.record).toEqual({
      sourceBitDepth: 16,
      targetBitDepth: 8,
      mode: 'quantize',
      toneMap: 'none',
      exposure: 0,
    })
  })
})

describe('downconvertPng16 tonemap path', () => {
  it('compresses highlights instead of clipping', () => {
    const result = downconvertPng16(imageOf(3, [65535, 65535, 65535]), { toneMap: 'reinhard' })
    expect(result.rgba8[0] ?? 255).toBeLessThan(255)
    expect(result.rgba8[0] ?? 0).toBeGreaterThan(180)
  })

  it('records the tonemap path and exposure', () => {
    const result = downconvertPng16(imageOf(3, [1, 2, 3]), { toneMap: 'reinhard', exposure: 1 })
    expect(result.record).toEqual({
      sourceBitDepth: 16,
      targetBitDepth: 8,
      mode: 'tonemap',
      toneMap: 'reinhard',
      exposure: 1,
    })
  })

  it('exposure brightens the result', () => {
    const base = downconvertPng16(imageOf(3, [8000, 8000, 8000]), { toneMap: 'reinhard' })
    const brighter = downconvertPng16(imageOf(3, [8000, 8000, 8000]), { toneMap: 'reinhard', exposure: 1 })
    expect(brighter.rgba8[0] ?? 0).toBeGreaterThan(base.rgba8[0] ?? 0)
  })

  it('does not mutate the input samples', () => {
    const image = imageOf(4, [100, 200, 300, 400])
    const before = Array.from(image.samples)
    downconvertPng16(image, { toneMap: 'reinhard' })
    expect(Array.from(image.samples)).toEqual(before)
  })
})
