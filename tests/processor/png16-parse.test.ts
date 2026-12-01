import { describe, expect, it } from 'vitest'

import { decodeSamplesBase64, parsePng16Json } from '../../src/processor/png16.js'

function toBase64(samples: number[]): string {
  const bytes = new Uint8Array(samples.length * 2)
  const view = new DataView(bytes.buffer)
  samples.forEach((value, index) => view.setUint16(index * 2, value, true))
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

describe('decodeSamplesBase64', () => {
  it('reads little-endian u16 pairs', () => {
    const samples = decodeSamplesBase64(toBase64([0x1234, 0xffff, 0x0001]))
    expect(Array.from(samples)).toEqual([0x1234, 0xffff, 0x0001])
  })

  it('returns empty array for empty input', () => {
    expect(decodeSamplesBase64('').length).toBe(0)
  })
})

describe('parsePng16Json', () => {
  it('parses a valid payload', () => {
    const json = JSON.stringify({
      ok: true,
      width: 2,
      height: 1,
      channels: 4,
      bitDepth: 16,
      samplesBase64: toBase64([1, 2, 3, 65535, 5, 6, 7, 8]),
    })
    const result = parsePng16Json(json)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.image.width).toBe(2)
      expect(result.image.channels).toBe(4)
      expect(result.image.samples[3]).toBe(65535)
    }
  })

  it('maps known error codes through', () => {
    const result = parsePng16Json(JSON.stringify({ ok: false, code: 'UNSUPPORTED_BIT_DEPTH', message: '8 bit' }))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('UNSUPPORTED_BIT_DEPTH')
  })

  it('falls back to INVALID_JSON for unknown codes', () => {
    const result = parsePng16Json(JSON.stringify({ ok: false, code: 'SOMETHING_NEW' }))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('INVALID_JSON')
  })

  it('rejects malformed json', () => {
    const result = parsePng16Json('not json')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('INVALID_JSON')
  })

  it('rejects sample count mismatch', () => {
    const json = JSON.stringify({
      ok: true, width: 4, height: 4, channels: 3, bitDepth: 16,
      samplesBase64: toBase64([1, 2, 3]),
    })
    const result = parsePng16Json(json)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('INVALID_JSON')
  })

  it('rejects non-16 bit depth and odd channel counts', () => {
    const bad = parsePng16Json(JSON.stringify({ ok: true, width: 1, height: 1, channels: 2, bitDepth: 16, samplesBase64: '' }))
    expect(bad.ok).toBe(false)
    const badDepth = parsePng16Json(JSON.stringify({ ok: true, width: 1, height: 1, channels: 3, bitDepth: 8, samplesBase64: '' }))
    expect(badDepth.ok).toBe(false)
  })
})
