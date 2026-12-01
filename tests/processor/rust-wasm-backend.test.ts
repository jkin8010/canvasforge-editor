import { describe, expect, it, vi } from 'vitest'
import {
  createRustWasmProcessorBackend,
  RustWasmImageProcessor,
  type RustWasmProcessorHost,
} from '../../src/processor/index.js'

function source() {
  return {
    assetId: 'source-1',
    blob: new Blob(['pixels'], { type: 'image/png' }),
    width: 2,
    height: 3,
    mimeType: 'image/png',
  }
}

describe('Rust/WASM Image Processor processor backend', () => {
  it('only advertises processing capabilities supported by the host ABI', () => {
    const host: RustWasmProcessorHost = {
      version: 'facade-v1',
      export: vi.fn(async () => new Uint8Array([1, 2, 3])),
    }
    const backend = createRustWasmProcessorBackend(host, { processCapabilities: ['filter'] })

    expect([...backend.capabilities]).toEqual(['export'])
  })

  it('passes source and mask bytes across the WASM boundary and normalizes the result', async () => {
    const process = vi.fn(async (_operation, bytes: Uint8Array, mask?: Uint8Array) => ({
      bytes: new Uint8Array([9, 8]),
      width: 4,
      height: 5,
      mimeType: 'image/webp',
      metadata: { backend: 'wasm' },
      sourceBytes: bytes,
      maskBytes: mask,
    }))
    const host: RustWasmProcessorHost = {
      version: 'facade-v2',
      process,
      export: vi.fn(async () => new Uint8Array()),
    }
    const processor = new RustWasmImageProcessor(createRustWasmProcessorBackend(host, {
      processCapabilities: ['mask'],
    }))
    await processor.initialize()

    const result = await processor.applyMask({
      source: source(),
      mask: { ...source(), assetId: 'mask-1', blob: new Blob(['mask'], { type: 'image/png' }) },
      mode: 'alpha',
      inverted: false,
    })

    expect(process).toHaveBeenCalledOnce()
    expect(process.mock.calls[0]?.[1]).toEqual(new Uint8Array([112, 105, 120, 101, 108, 115]))
    expect(process.mock.calls[0]?.[2]).toEqual(new Uint8Array([109, 97, 115, 107]))
    expect(result.assetId).toBe('source-1')
    expect(result.sourceOperation).toBe('mask')
    expect(result.mimeType).toBe('image/webp')
    expect(await result.blob.arrayBuffer()).toEqual(new Uint8Array([9, 8]).buffer)
  })

  it('normalizes the current document export into a Blob', async () => {
    const host: RustWasmProcessorHost = {
      version: 'facade-v1',
      export: vi.fn(async () => new Uint8Array([1, 2])),
    }
    const processor = new RustWasmImageProcessor(createRustWasmProcessorBackend(host))
    await processor.initialize()
    const result = await processor.export({
      source: source(),
      format: 'image/png',
    })

    expect(result.type).toBe('image/png')
    expect(await result.arrayBuffer()).toEqual(new Uint8Array([1, 2]).buffer)
  })

  it('forwards a selection-mask operation without requiring a second mask buffer', async () => {
    const process = vi.fn(async (operation, bytes: Uint8Array, mask?: Uint8Array) => ({
      bytes: new Uint8Array([7]),
      width: 2,
      height: 3,
      mimeType: 'image/png',
      operation,
      sourceBytes: bytes,
      maskBytes: mask,
    }))
    const host: RustWasmProcessorHost = {
      version: 'facade-v3',
      process,
      export: vi.fn(async () => new Uint8Array()),
    }
    const processor = new RustWasmImageProcessor(createRustWasmProcessorBackend(host, {
      processCapabilities: ['selection-mask'],
    }))
    await processor.initialize()

    await processor.materializeSelectionMask({
      source: source(),
      selection: {
        kind: 'vector',
        path: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }],
        fillRule: 'evenodd',
      },
      mode: 'luminance',
      inverted: true,
    })

    expect(process).toHaveBeenCalledOnce()
    expect(process.mock.calls[0]?.[0]).toMatchObject({ kind: 'selection-mask' })
    expect(process.mock.calls[0]?.[2]).toBeUndefined()
  })
})
