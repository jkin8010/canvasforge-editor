// @vitest-environment jsdom
/**
 * 内置示例纹理（TEX-01）。
 *
 * 它生成的是**真实 PNG 二进制**。若 PNG 结构写错，贴图会静默失败或产出黑块，
 * 而 UI 层看不出原因——因此这里直接校验 PNG 的字节结构与 CRC，而不只是"有没有返回字符串"。
 */

import { describe, expect, it } from 'vitest'

import {
  BUILTIN_TEXTURE_ASSET_ID,
  BUILTIN_TEXTURE_REVISION,
  BUILTIN_TEXTURE_SIZE,
  builtinTextureDataUrl,
  ensureBuiltinTextureAsset,
} from '../../src/react/texture/builtin-texture.js'

/** 解析 data URL 为字节。 */
function decodeDataUrl(dataUrl: string): Uint8Array {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/** 遍历 PNG chunk，返回 type → data 列表。 */
function readChunks(bytes: Uint8Array): Array<{ type: string; data: Uint8Array; crc: number; computedCrc: number }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const chunks = []
  let offset = 8
  while (offset < bytes.length) {
    const length = view.getUint32(offset)
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8))
    const data = bytes.subarray(offset + 8, offset + 8 + length)
    const crc = view.getUint32(offset + 8 + length)
    chunks.push({ type, data, crc, computedCrc: crc32(bytes.subarray(offset + 4, offset + 8 + length)) })
    offset += 12 + length
    if (type === 'IEND') break
  }
  return chunks
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[index] = value >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

describe('builtinTextureDataUrl', () => {
  it('produces a PNG data URL', () => {
    const dataUrl = builtinTextureDataUrl()
    expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true)
  })

  it('starts with the PNG signature', () => {
    const bytes = decodeDataUrl(builtinTextureDataUrl())
    expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
  })

  it('declares the expected dimensions, bit depth and RGBA colour type', () => {
    const bytes = decodeDataUrl(builtinTextureDataUrl())
    const header = readChunks(bytes).find((chunk) => chunk.type === 'IHDR')!
    const view = new DataView(header.data.buffer, header.data.byteOffset, header.data.byteLength)
    expect(view.getUint32(0)).toBe(BUILTIN_TEXTURE_SIZE)
    expect(view.getUint32(4)).toBe(BUILTIN_TEXTURE_SIZE)
    expect(header.data[8]).toBe(8) // bit depth
    expect(header.data[9]).toBe(6) // colour type RGBA
    expect(header.data[12]).toBe(0) // not interlaced
  })

  it('writes valid CRCs for every chunk', () => {
    // CRC 错会导致解码器直接拒绝，而报错信息很隐晦。
    const chunks = readChunks(decodeDataUrl(builtinTextureDataUrl()))
    expect(chunks.length).toBeGreaterThanOrEqual(3)
    for (const chunk of chunks) {
      expect(chunk.computedCrc, `${chunk.type} CRC mismatch`).toBe(chunk.crc)
    }
  })

  it('contains IHDR, IDAT and IEND in order', () => {
    const types = readChunks(decodeDataUrl(builtinTextureDataUrl())).map((chunk) => chunk.type)
    expect(types[0]).toBe('IHDR')
    expect(types).toContain('IDAT')
    expect(types[types.length - 1]).toBe('IEND')
  })

  it('is cached so repeated calls do not regenerate the image', () => {
    expect(builtinTextureDataUrl()).toBe(builtinTextureDataUrl())
  })
})

describe('ensureBuiltinTextureAsset', () => {
  it('registers the asset with the expected metadata', () => {
    const document = { assets: {} as Record<string, unknown> }
    const result = ensureBuiltinTextureAsset(document)
    expect(result).toEqual({ assetId: BUILTIN_TEXTURE_ASSET_ID, revision: BUILTIN_TEXTURE_REVISION })
    expect(document.assets[BUILTIN_TEXTURE_ASSET_ID]).toMatchObject({
      id: BUILTIN_TEXTURE_ASSET_ID,
      kind: 'image',
      mimeType: 'image/png',
      width: BUILTIN_TEXTURE_SIZE,
      height: BUILTIN_TEXTURE_SIZE,
    })
  })

  it('is idempotent and never overwrites an existing asset', () => {
    const document = { assets: { [BUILTIN_TEXTURE_ASSET_ID]: { id: 'existing' } } as Record<string, unknown> }
    ensureBuiltinTextureAsset(document)
    expect(document.assets[BUILTIN_TEXTURE_ASSET_ID]).toEqual({ id: 'existing' })
  })
})
