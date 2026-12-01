import { deflateSync, inflateSync } from 'node:zlib'

/**
 * 测试用最小 PNG codec（8-bit 非隔行；Rust 输出恒为 RGBA8，本仓输入也编成 RGBA8）。
 *
 * 抽成共享 helper：WASM 对拍与生产路径 benchmark 都需要"覆盖度 ↔ 不透明灰度 PNG"。
 */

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

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = Uint8Array.from([...type].map((character) => character.charCodeAt(0)))
  const body = new Uint8Array(typeBytes.length + data.length)
  body.set(typeBytes, 0)
  body.set(data, typeBytes.length)
  const chunk = new Uint8Array(12 + data.length)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, data.length)
  chunk.set(body, 4)
  view.setUint32(8 + data.length, crc32(body))
  return chunk
}

/** 覆盖度序列 → 不透明灰度 RGBA8 PNG。 */
export function encodeCoveragePng(width: number, height: number, coverage: readonly number[]): Uint8Array {
  const stride = width * 4 + 1
  const raw = new Uint8Array(stride * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0 // filter: none
    for (let x = 0; x < width; x += 1) {
      const value = coverage[y * width + x]!
      const offset = y * stride + 1 + x * 4
      raw[offset] = value
      raw[offset + 1] = value
      raw[offset + 2] = value
      raw[offset + 3] = 255
    }
  }
  const ihdr = new Uint8Array(13)
  const view = new DataView(ihdr.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type RGBA
  const signature = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])
  const chunks = [
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', new Uint8Array(deflateSync(raw))),
    pngChunk('IEND', new Uint8Array()),
  ]
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const png = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    png.set(chunk, offset)
    offset += chunk.length
  }
  return png
}

export interface DecodedPng {
  readonly width: number
  readonly height: number
  readonly coverage: number[]
  readonly opaque: boolean
  readonly gray: boolean
}

/** 解析 8-bit 非隔行 PNG（color type 0/2/6），校验不透明灰度并返回覆盖度序列。 */
export function decodeCoveragePng(bytes: Uint8Array): DecodedPng {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  const idat: Uint8Array[] = []
  while (offset < bytes.length) {
    const length = view.getUint32(offset)
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8))
    const data = bytes.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = view.getUint32(offset + 8)
      height = view.getUint32(offset + 12)
      bitDepth = data[8]!
      colorType = data[9]!
      interlace = data[12]!
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
    offset += 12 + length
  }
  if (bitDepth !== 8 || interlace !== 0) throw new Error(`unsupported PNG: depth ${bitDepth}, interlace ${interlace}`)
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 0
  if (!channels) throw new Error(`unsupported PNG color type ${colorType}`)
  const merged = new Uint8Array(idat.reduce((sum, data) => sum + data.length, 0))
  let mergeOffset = 0
  for (const data of idat) {
    merged.set(data, mergeOffset)
    mergeOffset += data.length
  }
  const inflated = new Uint8Array(inflateSync(merged))
  const stride = width * channels
  const pixels = new Uint8Array(stride * height)
  let previous = new Uint8Array(stride)
  for (let y = 0; y < height; y += 1) {
    const filter = inflated[y * (stride + 1)]!
    const row = inflated.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const current = new Uint8Array(stride)
    for (let index = 0; index < stride; index += 1) {
      const left = index >= channels ? current[index - channels]! : 0
      const up = previous[index]!
      const upLeft = index >= channels ? previous[index - channels]! : 0
      let value = row[index]!
      if (filter === 1) value += left
      else if (filter === 2) value += up
      else if (filter === 3) value += Math.floor((left + up) / 2)
      else if (filter === 4) {
        const estimate = left + up - upLeft
        const pa = Math.abs(estimate - left)
        const pb = Math.abs(estimate - up)
        const pc = Math.abs(estimate - upLeft)
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft
      } else if (filter !== 0) throw new Error(`unsupported PNG filter ${filter}`)
      current[index] = value & 0xff
    }
    pixels.set(current, y * stride)
    previous = current
  }
  const coverage: number[] = []
  let opaque = true
  let gray = true
  for (let index = 0; index < width * height; index += 1) {
    const base = index * channels
    if (channels === 1) {
      coverage.push(pixels[base]!)
      continue
    }
    const red = pixels[base]!
    const green = pixels[base + 1]!
    const blue = pixels[base + 2]!
    if (channels === 4 && pixels[base + 3] !== 255) opaque = false
    if (red !== green || green !== blue) gray = false
    coverage.push(red)
  }
  return { width, height, coverage, opaque, gray }
}
