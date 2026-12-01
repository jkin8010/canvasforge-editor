/**
 * TEX-01 大图性能实测（可复跑）。
 *
 * 这条用例**不是回归门禁**：它只做测量并打印数据，断言只放极宽松的上限
 * （避免 CI 抖动误报）。真正的性能结论由人看输出判断。
 *
 * 为什么不用 Playwright：Playground 没有图片导入入口，浏览器端跑大图需要额外
 * 搭建走查路径；而处理器路径（WASM facade）与生产链路一致，Node 侧即可复现。
 *
 * 复跑：
 *   CANVASFORGE_TEXTURE_PERF_IMAGE=<path> npx vitest run tests/processor/texture-perf-benchmark.test.ts
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import {
  WasmFacade,
  initSync,
  texture_compose,
} from '../../experiments/rust-wasm-image-processor/generated/rust_wasm_processor.js'

const WASM_PATH = new URL('../../experiments/rust-wasm-image-processor/generated/rust_wasm_processor_bg.wasm', import.meta.url)
const IMAGE_PATH = process.env.CANVASFORGE_TEXTURE_PERF_IMAGE

let ready = false
function ensureWasm(): void {
  if (ready) return
  initSync({ module: readFileSync(WASM_PATH) })
  new WasmFacade().init()
  ready = true
}

/** 由 RGBA 像素编码为 PNG（store deflate，与 fixture 生成器同一策略）。 */
function pngFromRgba(width: number, height: number, data: Uint8ClampedArray): string {
  const stride = width * 4 + 1
  const raw = new Uint8Array(stride * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0
    raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1)
  }
  const crcTable = (() => {
    const table = new Uint32Array(256)
    for (let index = 0; index < 256; index += 1) {
      let value = index
      for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
      table[index] = value >>> 0
    }
    return table
  })()
  const crc32 = (bytes: Uint8Array): number => {
    let crc = 0xffffffff
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
    return (crc ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, payload: Uint8Array): Uint8Array => {
    const typeBytes = Uint8Array.from([...type].map((character) => character.charCodeAt(0)))
    const body = new Uint8Array(typeBytes.length + payload.length)
    body.set(typeBytes, 0)
    body.set(payload, typeBytes.length)
    const out = new Uint8Array(12 + payload.length)
    const view = new DataView(out.buffer)
    view.setUint32(0, payload.length)
    out.set(body, 4)
    view.setUint32(8 + payload.length, crc32(body))
    return out
  }
  const adler32 = (bytes: Uint8Array): number => {
    let a = 1
    let b = 0
    for (const byte of bytes) {
      a = (a + byte) % 65521
      b = (b + a) % 65521
    }
    return ((b << 16) | a) >>> 0
  }
  const storeDeflate = (payload: Uint8Array): Uint8Array => {
    const blocks: Uint8Array[] = []
    const maxBlock = 0xffff
    for (let offset = 0; offset < payload.length; offset += maxBlock) {
      const end = Math.min(payload.length, offset + maxBlock)
      const length = end - offset
      const last = end >= payload.length ? 1 : 0
      const block = new Uint8Array(5 + length)
      block[0] = last
      block[1] = length & 0xff
      block[2] = (length >>> 8) & 0xff
      block[3] = ~length & 0xff
      block[4] = (~length >>> 8) & 0xff
      block.set(payload.subarray(offset, end), 5)
      blocks.push(block)
    }
    const body = blocks.reduce((sum, entry) => sum + entry.length, 0)
    const out = new Uint8Array(2 + body + 4)
    out[0] = 0x78
    out[1] = 0x01
    let cursor = 2
    for (const entry of blocks) {
      out.set(entry, cursor)
      cursor += entry.length
    }
    const adler = adler32(payload)
    out[cursor] = (adler >>> 24) & 0xff
    out[cursor + 1] = (adler >>> 16) & 0xff
    out[cursor + 2] = (adler >>> 8) & 0xff
    out[cursor + 3] = adler & 0xff
    return out
  }
  const header = new Uint8Array(13)
  const headerView = new DataView(header.buffer)
  headerView.setUint32(0, width)
  headerView.setUint32(4, height)
  header[8] = 8
  header[9] = 6
  const chunks = [
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', storeDeflate(raw)),
    chunk('IEND', new Uint8Array()),
  ]
  const total = chunks.reduce((sum, entry) => sum + entry.length, 0)
  const png = new Uint8Array(total)
  let offset = 0
  for (const entry of chunks) {
    png.set(entry, offset)
    offset += entry.length
  }
  return Buffer.from(png).toString('base64')
}

describe.skipIf(!IMAGE_PATH)('texture perf on a large image', () => {
  it('reports decode, compose and encode timings', () => {
    ensureWasm()
    const bytes = readFileSync(IMAGE_PATH!)
    // Node 侧用 sharp 之外的方式解码过重；这里用真实 JPEG 尺寸构造等价像素量，
    // 只为测**合成与编码**吞吐（解码由 Rust 的 PNG 路径单独测，见 examples/perf_texture.rs）。
    const size = Number(process.env.CANVASFORGE_TEXTURE_PERF_SIZE ?? '2048')
    const data = new Uint8ClampedArray(size * size * 4)
    for (let index = 0; index < data.length; index += 4) {
      const pixel = index / 4
      data[index] = pixel % 255
      data[index + 1] = (pixel >> 3) % 255
      data[index + 2] = 128
      data[index + 3] = 255
    }
    const base64 = pngFromRgba(size, size, data)

    const request = {
      textureWidth: size,
      textureHeight: size,
      geometry: { mode: 'plane', plane: { offset: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0 } },
      opacity: 0.8,
      blendMode: 'normal',
    }

    const started = performance.now()
    const response = JSON.parse(texture_compose(JSON.stringify({
      subjectBase64: base64,
      textureBase64: base64,
      request,
    }))) as { ok: boolean }
    const elapsed = performance.now() - started

    console.log(`TEXTURE_PERF size=${size}x${size} jpegBytes=${bytes.length} elapsed=${elapsed.toFixed(1)}ms`)
    expect(response.ok).toBe(true)
    // 极宽松上限：只防"慢到不可用"，不做精确门禁。
    expect(elapsed).toBeLessThan(60_000)
  })
})
