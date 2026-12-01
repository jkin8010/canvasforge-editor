import type { AnimatedPngInput } from './apng-document-export.js'
import { renderAnimatedFrames } from './apng-document-export.js'
import { encodeWithSquoosh } from './squoosh-encode.js'

export interface AnimatedWebpResult {
  readonly blob: Blob
  readonly width: number
  readonly height: number
  readonly frameCount: number
}

function writeAscii(target: Uint8Array, offset: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) target[offset + index] = text.charCodeAt(index)
}

function readAscii(source: Uint8Array, offset: number, length: number): string {
  let text = ''
  for (let index = 0; index < length; index += 1) text += String.fromCharCode(source[offset + index] ?? 0)
  return text
}

function readU32(source: Uint8Array, offset: number): number {
  return (source[offset] ?? 0) | ((source[offset + 1] ?? 0) << 8) | ((source[offset + 2] ?? 0) << 16) | ((source[offset + 3] ?? 0) << 24)
}

function writeU32(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff
  target[offset + 1] = (value >>> 8) & 0xff
  target[offset + 2] = (value >>> 16) & 0xff
  target[offset + 3] = (value >>> 24) & 0xff
}

function writeU24(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff
  target[offset + 1] = (value >>> 8) & 0xff
  target[offset + 2] = (value >>> 16) & 0xff
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const result = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const padded = data.length % 2 === 0 ? data : concatBytes([data, new Uint8Array(1)])
  const result = new Uint8Array(8 + padded.length)
  writeAscii(result, 0, type)
  writeU32(result, 4, data.length)
  result.set(data, 8)
  return result
}

/**
 * 从单帧 WebP 中取出图像 chunk：
 * - lossless 是单个 VP8L；
 * - lossy + alpha 是 ALPH + VP8；
 * - 跳过 VP8X，因为动画容器自己写 VP8X。
 */
function imageChunk(webp: Uint8Array): Uint8Array {
  if (readAscii(webp, 0, 4) !== 'RIFF' || readAscii(webp, 8, 4) !== 'WEBP') {
    throw new Error('invalid-webp-frame')
  }
  const chunks: Uint8Array[] = []
  let offset = 12
  while (offset + 8 <= webp.length) {
    const type = readAscii(webp, offset, 4)
    const size = readU32(webp, offset + 4)
    const end = offset + 8 + size + (size % 2)
    if (type === 'ALPH' || type === 'VP8 ' || type === 'VP8L') chunks.push(webp.subarray(offset, Math.min(end, webp.length)))
    offset = end
  }
  if (chunks.length === 0) throw new Error('webp-frame-chunk-missing')
  return concatBytes(chunks)
}

/**
 * 把逐帧 WebP（Squoosh 无损编码）封装成动画 WebP 容器。
 *
 * 结构与 libwebp mux 一致：RIFF/WEBP → VP8X(animation+alpha) → ANIM → N × ANMF。
 * 不依赖原生 webpmux，浏览器/Node 都可运行。
 */
export function muxAnimatedWebp(
  frames: readonly { webp: Uint8Array; durationMs: number }[],
  width: number,
  height: number,
  loopCount = 0,
): Uint8Array {
  if (frames.length === 0) throw new Error('animated-webp-frames-empty')
  const canvasWidth = Math.max(1, Math.min(16384, Math.round(width)))
  const canvasHeight = Math.max(1, Math.min(16384, Math.round(height)))

  const vp8x = new Uint8Array(10)
  vp8x[0] = 0x02 | 0x10 // animation + alpha
  writeU24(vp8x, 4, canvasWidth - 1)
  writeU24(vp8x, 7, canvasHeight - 1)

  const anim = new Uint8Array(6)
  writeU32(anim, 0, 0) // transparent background (BGRA)
  anim[4] = loopCount & 0xff
  anim[5] = (loopCount >>> 8) & 0xff

  const parts: Uint8Array[] = [chunk('VP8X', vp8x), chunk('ANIM', anim)]
  for (const frame of frames) {
    const header = new Uint8Array(16)
    writeU24(header, 0, 0) // x / 2
    writeU24(header, 3, 0) // y / 2
    writeU24(header, 6, canvasWidth - 1)
    writeU24(header, 9, canvasHeight - 1)
    writeU24(header, 12, Math.max(1, Math.min(0xffffff, Math.round(frame.durationMs))))
    header[15] = 0 // no blend, no dispose
    parts.push(chunk('ANMF', concatBytes([header, imageChunk(frame.webp)])))
  }

  const body = concatBytes(parts)
  const riff = new Uint8Array(12 + body.length)
  writeAscii(riff, 0, 'RIFF')
  writeU32(riff, 4, 4 + body.length)
  writeAscii(riff, 8, 'WEBP')
  riff.set(body, 12)
  return riff
}

/** 文档含 APNG 图层且目标为 WebP 时，导出动画 WebP。 */
export async function exportAnimatedWebp(input: AnimatedPngInput): Promise<AnimatedWebpResult | undefined> {
  const rendered = await renderAnimatedFrames({ ...input, fullFrames: true })
  if (!rendered) return undefined
  const frames: Array<{ webp: Uint8Array; durationMs: number }> = []
  for (const frame of rendered.frames) {
    // 有损动画帧允许 ALPH+VP8；muxer 会把图像 chunk 原样放进 ANMF。
    const blob = await encodeWithSquoosh(frame.image, 'image/webp', input.quality ?? 90)
    frames.push({ webp: new Uint8Array(await blob.arrayBuffer()), durationMs: frame.durationMs })
  }
  const bytes = muxAnimatedWebp(frames, rendered.width, rendered.height, 0)
  return { blob: new Blob([bytes.buffer as ArrayBuffer], { type: 'image/webp' }), width: rendered.width, height: rendered.height, frameCount: frames.length }
}
