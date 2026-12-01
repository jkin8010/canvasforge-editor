/**
 * EDGE-FIXTURE-01：软边 Mask fixture 的像素语义。
 *
 * 这张 fixture 曾经内联了一段**损坏的 base64**：解码后 99.8% 像素 alpha=0，
 * 唯一不透明区域是顶部 1px 横条。它被当成"软边 Mask"用，实际表现为"几乎全透明"，
 * 合成后硬切边界看起来像竖线——这就是竖线问题的真正来源。
 *
 * 现在 fixture 由代码生成，这里直接断言它的像素分布符合"软边"的预期。
 */

import { describe, expect, it, beforeEach } from 'vitest'

import { createPlaygroundDocuments } from '../../playground/fixture-documents.js'

/**
 * 解码 data URL PNG 的 RGBA 像素。
 *
 * fixture 生成器用的是 **store（未压缩）deflate**，因此这里直接用 `DecompressionStream`
 * 之外的方式解不了——改为纯 JS 解析 store 块，避免依赖 jsdom 缺失的 `createImageBitmap`。
 */
function decodeStorePng(dataUrl: string): { width: number; height: number; data: Uint8ClampedArray } {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 8
  let width = 0
  let height = 0
  const idat: number[] = []
  while (offset < bytes.length) {
    const length = view.getUint32(offset)
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8))
    const body = bytes.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = view.getUint32(offset + 8)
      height = view.getUint32(offset + 12)
    } else if (type === 'IDAT') {
      for (const byte of body) idat.push(byte)
    } else if (type === 'IEND') break
    offset += 12 + length
  }

  // zlib 头 2 字节 + store 块（BFINAL/BTYPE + LEN + NLEN + 原始数据）+ adler32(4)。
  const raw: number[] = []
  let cursor = 2
  while (cursor < idat.length - 4) {
    const header = idat[cursor]!
    const length = idat[cursor + 1]! | (idat[cursor + 2]! << 8)
    cursor += 5
    for (let index = 0; index < length; index += 1) raw.push(idat[cursor + index]!)
    cursor += length
    if (header & 1) break
  }

  const stride = width * 4 + 1
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * stride]
    if (filter !== 0) throw new Error('fixture is expected to use filter 0')
    for (let x = 0; x < width * 4; x += 1) {
      data[y * width * 4 + x] = raw[y * stride + 1 + x]!
    }
  }
  return { width, height, data }
}

function maskAssetOf(document: ReturnType<typeof createPlaygroundDocuments>[0]) {
  for (const asset of Object.values(document.assets)) {
    if (!asset) continue
    if (asset.source.kind === 'data' && asset.id.includes('mask')) return asset
  }
  return undefined
}

describe('edge-refine soft mask fixture', () => {
  let document: ReturnType<typeof createPlaygroundDocuments>[0]

  beforeEach(() => {
    document = createPlaygroundDocuments('edge-refine')[0]
  })

  it('exists and is a decodable PNG data URL', () => {
    const asset = maskAssetOf(document)
    expect(asset).toBeDefined()
    const source = asset!.source as { kind: 'data'; data: string }
    expect(source.data.startsWith('data:image/png;base64,')).toBe(true)
  })

  it('is not almost-entirely transparent any more', () => {
    const asset = maskAssetOf(document)!
    const source = asset.source as { kind: 'data'; data: string }
    const { data } = decodeStorePng(source.data)
    let transparent = 0
    let total = 0
    for (let offset = 0; offset + 3 < data.length; offset += 4) {
      total += 1
      if (data[offset + 3] === 0) transparent += 1
    }
    // 旧 fixture 是 99.8% 透明；新 fixture 应完全不透明（软边用亮度表达，不用 alpha）。
    expect(transparent / total).toBeLessThan(0.01)
  })

  it('contains a solid white keep region inside the soft band', () => {
    // 实心保留区刻意不在画面正中（为了让软边穿过验收 ROI），这里断言其内部确有纯白。
    const asset = maskAssetOf(document)!
    const source = asset.source as { kind: 'data'; data: string }
    const { width, data } = decodeStorePng(source.data)
    // 实心区中心 ≈ (550, 405)，见 fixture 里的 solid 定义。
    const offset = ((405 * width) + 550) * 4
    expect(data[offset]).toBe(255) // 亮度 = 保留
    expect(data[offset + 3]).toBe(255)
  })

  it('fades toward black at the edges, which is what makes it a *soft* edge', () => {
    const asset = maskAssetOf(document)!
    const source = asset.source as { kind: 'data'; data: string }
    const { width, height, data } = decodeStorePng(source.data)
    const topLeft = 0
    const midLeft = ((Math.floor(height / 2) * width) + 0) * 4
    // 左上角与左边界中点都应接近 0（删除）。
    expect(data[topLeft]).toBeLessThan(10)
    expect(data[midLeft]).toBeLessThan(10)
  })

  it('contains intermediate grey values, proving a gradient rather than a hard cut', () => {
    const asset = maskAssetOf(document)!
    const source = asset.source as { kind: 'data'; data: string }
    const { data } = decodeStorePng(source.data)
    const seen = new Set<number>()
    for (let offset = 0; offset + 3 < data.length; offset += 4 * 97) seen.add(data[offset]!)
    // 硬边 mask 只会有 0 和 255 两种值；软边必须有中间灰。
    const intermediate = [...seen].filter((value) => value > 20 && value < 235)
    expect(intermediate.length).toBeGreaterThan(10)
  })
})
