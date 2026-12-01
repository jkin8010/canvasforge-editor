import { describe, expect, it, vi } from 'vitest'

import {
  ImageProcessorError,
  RustWasmImageProcessor,
  type AssetResult,
  type RustWasmProcessorBackend,
  type ProcessorCapability,
  type ProcessorOperation,
  type ProcessorSource,
} from '../../src/processor/index.js'

const source: ProcessorSource = {
  assetId: 'input',
  blob: new Blob(['pixels'], { type: 'image/png' }),
  width: 4,
  height: 4,
  mimeType: 'image/png',
}

function createBackend(capabilities: ProcessorCapability[] = ['rasterize', 'export']): RustWasmProcessorBackend {
  const result: AssetResult = {
    assetId: 'result',
    blob: new Blob(['result'], { type: 'image/png' }),
    width: 4,
    height: 4,
    mimeType: 'image/png',
    sourceOperation: 'rasterize',
  }
  return {
    version: 'test-backend',
    capabilities: new Set(capabilities),
    initialize: vi.fn(),
    process: vi.fn(async (_operation: ProcessorOperation) => result),
    export: vi.fn(async () => result.blob),
    dispose: vi.fn(),
  }
}

describe('RustWasmImageProcessor', () => {
  it('delegates supported operations and returns versioned assets', async () => {
    const backend = createBackend()
    const processor = new RustWasmImageProcessor(backend)

    await processor.initialize()
    const result = await processor.rasterize({ source })

    expect(result.assetId).toBe('result')
    expect(backend.process).toHaveBeenCalledWith({ kind: 'rasterize', input: { source } })
  })

  it('rejects unsupported operations before invoking the backend', async () => {
    const backend = createBackend(['export'])
    const processor = new RustWasmImageProcessor(backend)
    await processor.initialize()

    await expect(processor.applyFilter({ source, filter: 'blur' })).rejects.toMatchObject({
      name: 'ImageProcessorError',
      code: 'UNSUPPORTED',
      capability: 'filter',
    } satisfies Partial<ImageProcessorError>)
    expect(backend.process).not.toHaveBeenCalled()
  })

  it('delegates selection materialization as a processor operation', async () => {
    const backend = createBackend(['selection-mask', 'export'])
    const processor = new RustWasmImageProcessor(backend)
    await processor.initialize()
    const selection = {
      kind: 'vector' as const,
      path: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }],
      fillRule: 'nonzero' as const,
    }

    await processor.materializeSelectionMask({ source, selection, mode: 'alpha', inverted: false })

    expect(backend.process).toHaveBeenCalledWith({
      kind: 'selection-mask',
      input: { source, selection, mode: 'alpha', inverted: false },
    })
  })

  it('immediately rejects in-flight work when pending work is canceled', async () => {
    let finish!: (result: AssetResult) => void
    const backend = createBackend()
    backend.process = vi.fn(() => new Promise<AssetResult>((resolve) => { finish = resolve }))
    backend.cancelPending = vi.fn()
    const processor = new RustWasmImageProcessor(backend)
    await processor.initialize()

    const operation = processor.rasterize({ source })
    processor.cancelPending('document changed')

    await expect(operation).rejects.toMatchObject({ name: 'AbortError', message: 'document changed' })
    expect(backend.cancelPending).toHaveBeenCalledWith('document changed')
    finish({
      assetId: 'late-result',
      blob: new Blob(['late']),
      width: 1,
      height: 1,
      mimeType: 'image/png',
      sourceOperation: 'rasterize',
    })
  })

  it('does not expose backend calls before initialization', async () => {
    const backend = createBackend()
    const processor = new RustWasmImageProcessor(backend)

    await expect(processor.export({ source, format: 'image/png' })).rejects.toMatchObject({
      code: 'NOT_INITIALIZED',
    })
    expect(backend.export).not.toHaveBeenCalled()
  })

  it('maps backend failures to runtime errors and can be disposed', async () => {
    const backend = createBackend()
    backend.process = vi.fn(async () => { throw new Error('WASM failed') })
    const processor = new RustWasmImageProcessor(backend)
    await processor.initialize()

    await expect(processor.rasterize({ source })).rejects.toMatchObject({
      code: 'RUNTIME_ERROR',
      message: 'Rust/WASM processor rasterize failed',
    })
    await processor.dispose()
    expect(backend.dispose).toHaveBeenCalledOnce()
  })
})
