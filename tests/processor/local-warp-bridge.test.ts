import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import {
  WasmFacade,
  initSync,
  local_warp,
  local_warp_capabilities,
  local_warp_rgba,
} from '../../experiments/rust-wasm-image-processor/generated/rust_wasm_processor.js'
import {
  buildWarpGridRequest,
  decodeWarpRgbaResponse,
  describeWarpError,
} from '../../src/react/warp/warp-processor-bridge.js'
import type { LocalWarpDefinition } from '../../src/core/index.js'
import { createLocalWarpDefinition } from '../../src/core/index.js'
import { decodeCoveragePng, encodeCoveragePng } from './png-codec.js'

/**
 * WARP-02/03 接线测试：TS 请求构造 ↔ Rust `local_warp` 的真实 WASM 产物。
 *
 * 这里不重测 Rust 内部算法（那由 `cargo test` 的 26 个用例负责），只锁住**跨语言边界**：
 * 字段名/坐标约定、恒等网格的逐字节往返、mask 外像素不变、结构化错误码能原样传回 TS。
 */

const WASM_PATH = new URL('../../experiments/rust-wasm-image-processor/generated/rust_wasm_processor_bg.wasm', import.meta.url)

let ready = false

/**
 * warp 的四则运算是 wasm-bindgen **free function**（不在 `WasmFacade` 类上），
 * 与 `local_warp_capabilities` 一起由生成模块直接导出；这里只负责初始化一次运行时。
 */
function ensureWasm(): void {
  if (ready) return
  initSync({ module: readFileSync(WASM_PATH) })
  // 既有 `WasmFacade.init()` 负责初始化 wasm-bindgen 的全局状态。
  new WasmFacade().init()
  ready = true
}

const SIZE = 8

/**
 * 生成一张**斜向**归一化梯度的测试图。
 *
 * 关键：每个通道都必须沿 x 与 y **同时**变化。若只用 `x*20` 作 R、`y*20` 作 G，
 * 那么纯垂直平移只会把整行 G 变成相邻行的 G、纯水平平移只改 R —— 而图层里每行/每列
 * 本来就相同，结果"看起来没变"，会让测试无法区分"正确平移"与"根本没变形"。
 */
function sourcePixels(): number[] {
  const pixels: number[] = []
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      pixels.push(x * 20 + y * 5, y * 20 + x * 5, 100 + x + y, 255)
    }
  }
  return pixels
}

function rgbaPng(pixels: readonly number[]): Uint8Array {
  const stride = SIZE * 4 + 1
  const raw = new Uint8Array(stride * SIZE)
  for (let y = 0; y < SIZE; y += 1) {
    raw[y * stride] = 0 // filter: none
    raw.set(pixels.slice(y * SIZE * 4, (y + 1) * SIZE * 4), y * stride + 1)
  }
  return encodeRgba(raw, SIZE, SIZE)
}

/** 直接复用覆盖度编码器再改 alpha：用它生成 RGBA PNG，避免再写一份 CRC/zlib 逻辑。 */
function encodeRgba(raw: Uint8Array, width: number, height: number): Uint8Array {
  // `encodeCoveragePng` 写的是不透明灰度；这里需要逐通道原样写，所以自己拼一遍。
  const pngChunk = (type: string, data: Uint8Array): Uint8Array => {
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
  const { deflateSync } = require('node:zlib') as typeof import('node:zlib')
  const ihdr = new Uint8Array(13)
  const view = new DataView(ihdr.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  ihdr[8] = 8
  ihdr[9] = 6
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

/** 2×2 网格（覆盖整张图）的定义，所有点可被拖动。 */
function squareDefinition(columns = 2, rows = 2): LocalWarpDefinition {
  const controlPoints = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const source = { x: (column / (columns - 1)) * SIZE, y: (row / (rows - 1)) * SIZE }
      controlPoints.push({ id: `grid:${column}:${row}`, column, row, source })
    }
  }
  return createLocalWarpDefinition({
    sourceAssetId: 'asset-1',
    sourceRevision: 'rev-1',
    documentId: 'doc-1',
    layerId: 'layer-1',
    space: 'layer',
    bounds: { x: 0, y: 0, width: SIZE, height: SIZE },
    columns,
    rows,
    controlPoints,
    baseRevision: 'doc-rev-1',
  })
}

describe('warp processor bridge', () => {
  it('reports the frozen algorithm identity through the wasm capabilities export', () => {
    const raw = (ensureWasm(), local_warp_capabilities())
    const capabilities = JSON.parse(raw) as { algorithm: string; algorithmVersion: number; boundaryModes: string[] }
    expect(capabilities.algorithm).toBe('regular-grid-inverse-bilinear')
    expect(capabilities.algorithmVersion).toBe(1)
    expect(capabilities.boundaryModes).toEqual(['clamp'])
  })

  it('round-trips an untouched grid byte-for-byte', () => {
    const pixels = sourcePixels()
    const source = rgbaPng(pixels)
    const definition = squareDefinition()
    const request = buildWarpGridRequest(definition)
    expect(request.points).toHaveLength(4)

    const response = decodeWarpRgbaResponse((ensureWasm(), local_warp_rgba)(JSON.stringify({
      sourceBase64: base64(source),
      grid: request,
    })))
    expect(response.width).toBe(SIZE)
    expect(response.height).toBe(SIZE)
    // 恒等网格 ⇒ 输出与源逐字节一致（含 alpha 通道）。
    expect(response.rgba).toEqual(Uint8Array.from(pixels))
  })

  it('moves pixels when a control point is displaced', () => {
    const source = rgbaPng(sourcePixels())
    const definition = squareDefinition()
    // 右上角点向左下拖 3px：顶部一带的像素应被挤压。
    const displaced: LocalWarpDefinition = {
      ...definition,
      controlPoints: definition.controlPoints.map((point) => (
        point.id === 'grid:1:0' ? { ...point, position: { x: point.source.x - 3, y: point.source.y + 1 } } : point
      )),
    }
    const response = decodeWarpRgbaResponse((ensureWasm(), local_warp_rgba)(JSON.stringify({
      sourceBase64: base64(source),
      grid: buildWarpGridRequest(displaced),
    })))
    const original = Uint8Array.from(sourcePixels())
    expect(response.rgba.length).toBe(original.length)
    // 至少有一些像素发生变化（防止"根本没变形"的假通过）。
    let changed = 0
    for (let index = 0; index < original.length; index += 1) {
      if (response.rgba[index] !== original[index]) changed += 1
    }
    expect(changed).toBeGreaterThan(0)
  })

  it('keeps pixels outside the mask byte-identical', () => {
    const pixels = sourcePixels()
    const source = rgbaPng(pixels)
    const definition = squareDefinition()
    const displaced: LocalWarpDefinition = {
      ...definition,
      controlPoints: definition.controlPoints.map((point) => (
        { ...point, position: { x: point.source.x, y: point.source.y + 2 } }
      )),
    }
    // 只有中间两行（y=3,4）的 x∈[2,5] 被选中。
    const coverage = new Array<number>(SIZE * SIZE).fill(0)
    for (let y = 3; y <= 4; y += 1) {
      for (let x = 2; x <= 5; x += 1) coverage[y * SIZE + x] = 255
    }
    const response = decodeWarpRgbaResponse((ensureWasm(), local_warp_rgba)(JSON.stringify({
      sourceBase64: base64(source),
      maskBase64: base64(encodeCoveragePng(SIZE, SIZE, coverage)),
      grid: buildWarpGridRequest(displaced),
    })))
    const original = Uint8Array.from(pixels)
    let changedInside = 0
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1) {
        const offset = (y * SIZE + x) * 4
        const inside = coverage[y * SIZE + x]! > 0
        if (inside) {
          if (response.rgba[offset] !== original[offset]) changedInside += 1
          continue
        }
        for (let channel = 0; channel < 4; channel += 1) {
          expect(response.rgba[offset + channel]).toBe(original[offset + channel])
        }
      }
    }
    expect(changedInside).toBeGreaterThan(0)
  })

  it('surfaces a structured Rust error code instead of a silent success', () => {
    const source = rgbaPng(sourcePixels())
    const response = JSON.parse((ensureWasm(), local_warp)(JSON.stringify({
      sourceBase64: base64(source),
      grid: { columns: 0, rows: 2, points: [] },
    }))) as { ok: boolean; error?: { code?: string } }
    expect(response.ok).toBe(false)
    expect(typeof response.error?.code).toBe('string')
    // TS 侧必须能把结构化错误翻译成稳定的文案 key，而不是抛出裸字符串。
    const described = describeWarpError(response.error?.code ?? null)
    expect(described.code).toBe(response.error?.code)
    expect(described.noticeKey.startsWith('warp.error.')).toBe(true)
  })

  it('keeps the mask decoder helper in sync with the coverage encoder', () => {
    // 防止 bridge 与测试各自换一套 PNG 约定却悄悄失配。
    const coverage = [0, 128, 255, 64]
    const decoded = decodeCoveragePng(encodeCoveragePng(2, 2, coverage))
    expect(decoded.width).toBe(2)
    expect(decoded.coverage).toEqual(coverage)
  })
})

function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}