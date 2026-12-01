import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createRustWasmProcessorBackend,
  RustWasmImageProcessor,
  type RustWasmProcessorHost,
} from '../../src/processor/index.js'

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const SVG_TEXT = '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="1"><rect width="2" height="1" fill="white"/></svg>'
/** The bytes the fake canvas encoder produces: a real PNG signature plus a payload marker. */
const ENCODED_PNG = new Uint8Array([...PNG_SIGNATURE, 0x42, 0x42])

function isPng(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)
}

/**
 * Simulates only what the normalization path needs from a browser: an `Image` that can decode,
 * a `canvas` that re-encodes to PNG, and `URL.createObjectURL`. Node has none of them, so without
 * the stub the normalizer intentionally falls back to pass-through.
 */
function stubBrowserRasterizer(): void {
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage: () => undefined }),
    toBlob: (callback: (blob: Blob | null) => void) => callback(new Blob([ENCODED_PNG], { type: 'image/png' })),
  }
  vi.stubGlobal('document', { createElement: () => canvas })
  vi.stubGlobal('Image', class {
    naturalWidth = 2
    naturalHeight = 1
    src = ''
    async decode(): Promise<void> {}
  })
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:stub', revokeObjectURL: () => undefined })
}

function svgSource(assetId: string) {
  return {
    assetId,
    blob: new Blob([SVG_TEXT], { type: 'image/svg+xml' }),
    width: 2,
    height: 1,
    mimeType: 'image/svg+xml',
  }
}

function pngSource(assetId: string) {
  const bytes = new Uint8Array([...PNG_SIGNATURE, 0x11, 0x22])
  return {
    assetId,
    blob: new Blob([bytes], { type: 'image/png' }),
    width: 2,
    height: 1,
    mimeType: 'image/png',
    bytes,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('processor boundary raster input normalization', () => {
  it('rasterizes an SVG source and an SVG mask before calling the WASM host', async () => {
    stubBrowserRasterizer()
    const process = vi.fn(async (_operation, source: Uint8Array, mask?: Uint8Array) => ({
      bytes: ENCODED_PNG,
      width: 2,
      height: 1,
      mimeType: 'image/png',
      receivedSource: source,
      receivedMask: mask,
    }))
    const host: RustWasmProcessorHost = {
      version: 'facade-raster',
      process,
      export: vi.fn(async () => ENCODED_PNG),
    }
    const processor = new RustWasmImageProcessor(createRustWasmProcessorBackend(host, {
      processCapabilities: ['mask'],
    }))
    await processor.initialize()

    await processor.applyMask({
      source: svgSource('source-1'),
      mask: svgSource('mask-1'),
      mode: 'alpha',
      inverted: false,
    })

    const call = process.mock.calls[0]!
    // 源与遮罩都必须变成 PNG 才能通过 Rust 的两套解码入口。
    expect(isPng(call[1])).toBe(true)
    expect(isPng(call[2]!)).toBe(true)
    expect(call[1]).toEqual(ENCODED_PNG)
  })

  it('rasterizes the restore original for the brush operation', async () => {
    stubBrowserRasterizer()
    const process = vi.fn(async (_operation, _source: Uint8Array, _mask: Uint8Array | undefined, original?: Uint8Array) => ({
      bytes: ENCODED_PNG,
      width: 2,
      height: 1,
      mimeType: 'image/png',
      receivedOriginal: original,
    }))
    const host: RustWasmProcessorHost = {
      version: 'facade-raster',
      process,
      export: vi.fn(async () => ENCODED_PNG),
    }
    const processor = new RustWasmImageProcessor(createRustWasmProcessorBackend(host, {
      processCapabilities: ['brush'],
    }))
    await processor.initialize()

    await processor.brush({
      source: pngSource('mask-asset'),
      originalSource: svgSource('mask-original'),
      strokes: [{ x: 1, y: 0.5, radius: 1, opacity: 1, hardness: 1 }],
      mode: 'restore',
    })

    const call = process.mock.calls[0]!
    expect(isPng(call[3]!)).toBe(true)
  })

  it('passes PNG payloads through byte for byte', async () => {
    stubBrowserRasterizer()
    const process = vi.fn(async (_operation, source: Uint8Array) => ({
      bytes: ENCODED_PNG,
      width: 2,
      height: 1,
      mimeType: 'image/png',
      receivedSource: source,
    }))
    const host: RustWasmProcessorHost = {
      version: 'facade-raster',
      process,
      export: vi.fn(async () => ENCODED_PNG),
    }
    const processor = new RustWasmImageProcessor(createRustWasmProcessorBackend(host, {
      processCapabilities: ['rasterize'],
    }))
    await processor.initialize()

    const input = pngSource('source-1')
    await processor.rasterize({ source: input })

    expect(process.mock.calls[0]![1]).toEqual(input.bytes)
  })
})
