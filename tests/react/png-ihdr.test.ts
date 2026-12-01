import { describe, expect, it } from 'vitest'

import { parsePngIhdr, parsePngIhdrFromDataUrl } from '../../src/processor/png-ihdr.js'

function png(bitDepth: number, colorType: number, interlace = 0): Uint8Array {
  const bytes = new Uint8Array(33)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const view = new DataView(bytes.buffer)
  view.setUint32(8, 13)
  bytes.set([0x49, 0x48, 0x44, 0x52], 12)
  view.setUint32(16, 32)
  view.setUint32(20, 32)
  bytes[24] = bitDepth
  bytes[25] = colorType
  bytes[26] = 0
  bytes[27] = 0
  bytes[28] = interlace
  return bytes
}

describe('PNG IHDR helper', () => {
  it('reads 8-bit and 16-bit IHDR without wasm', () => {
    expect(parsePngIhdr(png(8, 6))).toMatchObject({ width: 32, height: 32, bitDepth: 8, colorType: 6, colorTypeName: 'rgba', highBitDepth: false })
    expect(parsePngIhdr(png(16, 2))).toMatchObject({ bitDepth: 16, colorType: 2, colorTypeName: 'rgb', highBitDepth: true })
    expect(parsePngIhdr(png(16, 0))).toMatchObject({ colorTypeName: 'grayscale', highBitDepth: true })
  })

  it('rejects non-PNG, truncated and invalid IHDR combinations', () => {
    expect(parsePngIhdr(new Uint8Array([1, 2, 3]))).toBeUndefined()
    expect(parsePngIhdr(new Uint8Array(33))).toBeUndefined()
    expect(parsePngIhdr(png(12, 2))).toBeUndefined()
    expect(parsePngIhdr(png(16, 3))).toBeUndefined()
    expect(parsePngIhdr(png(8, 5))).toBeUndefined()
    expect(parsePngIhdr(png(8, 2, 2))).toBeUndefined()
  })

  it('parses PNG base64 data URLs only', () => {
    const bytes = png(16, 2)
    const base64 = btoa(String.fromCharCode(...bytes))
    expect(parsePngIhdrFromDataUrl(`data:image/png;base64,${base64}`)).toMatchObject({ bitDepth: 16 })
    expect(parsePngIhdrFromDataUrl('data:image/svg+xml;base64,AAAA')).toBeUndefined()
    expect(parsePngIhdrFromDataUrl('not-a-data-url')).toBeUndefined()
  })
})
