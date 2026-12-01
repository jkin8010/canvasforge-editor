/**
 * 文档级 APNG 组装（不依赖 Rust）：支持帧矩形、dispose/blend 与首帧全画布背景。
 *
 * 参考 APNG 规范：IHDR + acTL + 每帧 fcTL + (IDAT | fdAT)。
 * 画布/像素格式来自第 0 帧 PNG；后续帧可以是较小的矩形，但必须同为 RGBA8。
 */

export interface ApngFrameInput {
  readonly png: Uint8Array
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly durationMs: number
}

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let value = n
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[n] = value >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function writeU32(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff
  target[offset + 1] = (value >>> 16) & 0xff
  target[offset + 2] = (value >>> 8) & 0xff
  target[offset + 3] = value & 0xff
}

function writeU16(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 8) & 0xff
  target[offset + 1] = value & 0xff
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const result = new Uint8Array(total)
  let offset = 0
  for (const part of parts) { result.set(part, offset); offset += part.length }
  return result
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new Uint8Array(4)
  for (let index = 0; index < 4; index += 1) typeBytes[index] = type.charCodeAt(index)
  const output = new Uint8Array(12 + data.length)
  writeU32(output, 0, data.length)
  output.set(typeBytes, 4)
  output.set(data, 8)
  writeU32(output, 8 + data.length, crc32(concat([typeBytes, data])))
  return output
}

function readU32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 24 | (bytes[offset + 1] ?? 0) << 16 | (bytes[offset + 2] ?? 0) << 8 | (bytes[offset + 3] ?? 0)) >>> 0
}

interface PngParts {
  readonly ihdr: Uint8Array
  readonly idat: Uint8Array
  readonly width: number
  readonly height: number
}

function readPng(bytes: Uint8Array): PngParts {
  if (PNG_SIGNATURE.some((value, index) => bytes[index] !== value)) throw new Error('invalid-apng-frame-png')
  let offset = 8
  let ihdr: Uint8Array | undefined
  const idats: Uint8Array[] = []
  let width = 0
  let height = 0
  while (offset + 12 <= bytes.length) {
    const length = readU32(bytes, offset)
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8))
    const data = bytes.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      ihdr = data
      width = readU32(data, 0)
      height = readU32(data, 4)
    } else if (type === 'IDAT') {
      idats.push(data)
    }
    offset += 12 + length
    if (type === 'IEND') break
  }
  if (!ihdr || idats.length === 0) throw new Error('invalid-apng-frame-png')
  return { ihdr, idat: concat(idats), width, height }
}

/** 组装 APNG：第 0 帧必须是全画布，后续帧可带自己的 x/y/width/height。 */
export function muxAnimatedPng(
  frames: readonly ApngFrameInput[],
  canvasWidth: number,
  canvasHeight: number,
  loopCount = 0,
): Uint8Array {
  if (frames.length === 0) throw new Error('apng-frames-empty')
  const first = readPng(frames[0]!.png)
  if (first.width !== canvasWidth || first.height !== canvasHeight) throw new Error('apng-first-frame-size-mismatch')

  const actl = new Uint8Array(8)
  writeU32(actl, 0, frames.length)
  writeU32(actl, 4, loopCount)
  const parts: Uint8Array[] = [PNG_SIGNATURE, chunk('IHDR', first.ihdr), chunk('acTL', actl)]
  let sequence = 0

  frames.forEach((frame, index) => {
    const png = readPng(frame.png)
    const fctl = new Uint8Array(26)
    writeU32(fctl, 0, sequence++)
    writeU32(fctl, 4, frame.width)
    writeU32(fctl, 8, frame.height)
    writeU32(fctl, 12, frame.x)
    writeU32(fctl, 16, frame.y)
    const delay = Math.max(1, Math.min(0xffff, Math.round(frame.durationMs)))
    writeU16(fctl, 20, delay)
    writeU16(fctl, 22, 1000)
    fctl[24] = index === 0 ? 0 : 1 // 后续帧先清空矩形，避免透明像素残留上一帧
    fctl[25] = 0 // source-over
    parts.push(chunk('fcTL', fctl))
    if (index === 0) {
      parts.push(chunk('IDAT', png.idat))
    } else {
      const fdat = new Uint8Array(4 + png.idat.length)
      writeU32(fdat, 0, sequence++)
      fdat.set(png.idat, 4)
      parts.push(chunk('fdAT', fdat))
    }
  })

  parts.push(chunk('IEND', new Uint8Array(0)))
  return concat(parts)
}
