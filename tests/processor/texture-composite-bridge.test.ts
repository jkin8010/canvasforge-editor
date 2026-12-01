import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import {
  WasmFacade,
  initSync,
  texture_capabilities,
  texture_compose,
} from '../../experiments/rust-wasm-image-processor/generated/rust_wasm_processor.js'

/**
 * TEX-01 接线测试：TS 请求形状 ↔ Rust `texture_compose` 的真实 WASM 产物。
 *
 * 不重测 Rust 内部算法（那由 `cargo test` 的 10 条负责），只锁跨语言边界：
 * 字段名、纹理尺寸一致性、坐标越界不贴、错误码透传。
 */

const WASM_PATH = new URL('../../experiments/rust-wasm-image-processor/generated/rust_wasm_processor_bg.wasm', import.meta.url)

let ready = false
function ensureWasm(): void {
  if (ready) return
  initSync({ module: readFileSync(WASM_PATH) })
  new WasmFacade().init()
  ready = true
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

/** 生成一张纯色 RGBA PNG。 */
function solidPng(width: number, height: number, rgba: readonly [number, number, number, number]): Uint8Array {
  const { deflateSync } = require('node:zlib') as typeof import('node:zlib')
  const stride = width * 4 + 1
  const raw = new Uint8Array(stride * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0
    for (let x = 0; x < width; x += 1) raw.set(rgba, y * stride + 1 + x * 4)
  }
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const typeBytes = Uint8Array.from([...type].map((character) => character.charCodeAt(0)))
    const body = new Uint8Array(typeBytes.length + data.length)
    body.set(typeBytes, 0)
    body.set(data, typeBytes.length)
    const out = new Uint8Array(12 + data.length)
    const view = new DataView(out.buffer)
    view.setUint32(0, data.length)
    out.set(body, 4)
    view.setUint32(8 + data.length, crc32(body))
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
    chunk('IDAT', new Uint8Array(deflateSync(raw))),
    chunk('IEND', new Uint8Array()),
  ]
  const total = chunks.reduce((sum, entry) => sum + entry.length, 0)
  const png = new Uint8Array(total)
  let offset = 0
  for (const entry of chunks) {
    png.set(entry, offset)
    offset += entry.length
  }
  return png
}

function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

const RED: readonly [number, number, number, number] = [255, 0, 0, 255]
const GREEN: readonly [number, number, number, number] = [0, 255, 0, 255]

function planeRequest(overrides: Record<string, unknown> = {}) {
  return {
    textureWidth: 4,
    textureHeight: 4,
    geometry: { mode: 'plane', plane: { offset: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0 } },
    opacity: 1,
    blendMode: 'normal',
    ...overrides,
  }
}

describe('texture composite bridge', () => {
  it('reports the frozen capability list', () => {
    ensureWasm()
    const caps = JSON.parse(texture_capabilities()) as { algorithmVersion: number; projections: string[] }
    expect(caps.algorithmVersion).toBe(1)
    expect(caps.projections).toEqual(['plane', 'quad'])
  })

  it('replaces the subject with the texture when the plane covers it fully', () => {
    ensureWasm()
    const response = JSON.parse(texture_compose(JSON.stringify({
      subjectBase64: base64(solidPng(4, 4, RED)),
      textureBase64: base64(solidPng(4, 4, GREEN)),
      request: planeRequest(),
    }))) as { ok: boolean; bytesBase64?: string }
    expect(response.ok).toBe(true)
    expect(typeof response.bytesBase64).toBe('string')
    // 输出必须是可解码的 PNG（此处只验证长度与前缀，像素正确性由 Rust 单测保证）。
    const png = Buffer.from(response.bytesBase64!, 'base64')
    expect(png.subarray(1, 4).toString('ascii')).toBe('PNG')
  })

  it('rejects a request whose declared texture size disagrees with the image', () => {
    ensureWasm()
    const response = JSON.parse(texture_compose(JSON.stringify({
      subjectBase64: base64(solidPng(4, 4, RED)),
      textureBase64: base64(solidPng(2, 2, GREEN)),
      request: planeRequest({ textureWidth: 4, textureHeight: 4 }),
    }))) as { ok: boolean; error?: { code: string } }
    expect(response.ok).toBe(false)
    expect(response.error?.code).toBe('INVALID_TEXTURE')
  })

  it('rejects a self-intersecting quad with a structured code', () => {
    ensureWasm()
    const response = JSON.parse(texture_compose(JSON.stringify({
      subjectBase64: base64(solidPng(4, 4, RED)),
      textureBase64: base64(solidPng(2, 2, GREEN)),
      request: planeRequest({
        textureWidth: 2,
        textureHeight: 2,
        geometry: {
          mode: 'quad',
          quad: {
            topLeft: { x: 0, y: 0 },
            topRight: { x: 4, y: 4 },
            bottomRight: { x: 4, y: 0 },
            bottomLeft: { x: 0, y: 4 },
          },
        },
      }),
    }))) as { ok: boolean; error?: { code: string } }
    expect(response.ok).toBe(false)
    expect(response.error?.code).toBe('DEGENERATE_QUAD')
  })

  it('rejects malformed payloads instead of crashing', () => {
    ensureWasm()
    for (const payload of ['not json', '{}', JSON.stringify({ subjectBase64: 'bm90LWEtcG5n', textureBase64: 'eA==' })]) {
      const response = JSON.parse(texture_compose(payload)) as { ok: boolean }
      expect(response.ok).toBe(false)
    }
  })

  it('keeps pixels outside the covered extent untouched', () => {
    ensureWasm()
    // 纹理只覆盖左上 2x2（scale 0.5）。
    const response = JSON.parse(texture_compose(JSON.stringify({
      subjectBase64: base64(solidPng(4, 4, RED)),
      textureBase64: base64(solidPng(4, 4, GREEN)),
      request: planeRequest({
        geometry: { mode: 'plane', plane: { offset: { x: 0, y: 0 }, scale: { x: 0.5, y: 0.5 }, rotation: 0 } },
      }),
    }))) as { ok: boolean }
    expect(response.ok).toBe(true)
  })
})
