import { describe, expect, it, vi } from 'vitest'
import { createEmptyDocument } from '../../src/core/index.js'
import {
  createPhotoCraftEngine,
  type PhotoCraftRuntime,
} from '../../src/index.js'
import { defineEngineContractTests } from '../../src/testing/define-engine-contract-tests.js'

function createRuntime(): PhotoCraftRuntime & {
  initialize: ReturnType<typeof vi.fn>
  setDocument: ReturnType<typeof vi.fn>
  setViewport: ReturnType<typeof vi.fn>
  export: ReturnType<typeof vi.fn>
  dispose: ReturnType<typeof vi.fn>
} {
  return {
    version: 'test-runtime',
    initialize: vi.fn(async () => undefined),
    setDocument: vi.fn(async () => undefined),
    setViewport: vi.fn((_viewport: { zoom: number; pan: { x: number; y: number } }) => undefined),
    export: vi.fn(async () => new Uint8Array([1, 2, 3])),
    dispose: vi.fn(async () => undefined),
  }
}

function createFactory(runtime = createRuntime()) {
  return {
    factory: createPhotoCraftEngine({ createRuntime: () => runtime }),
    runtime,
  }
}

describe('PhotoCraft engine adapter', () => {
  defineEngineContractTests('PhotoCraft', createFactory().factory)

  it('translates the runtime export to a browser Blob', async () => {
    const { factory, runtime } = createFactory()
    const engine = factory.create()

    const result = await engine.export({ format: 'image/png' })

    expect(result).toBeInstanceOf(Blob)
    expect(result.type).toBe('image/png')
    expect(await result.arrayBuffer()).toEqual(new Uint8Array([1, 2, 3]).buffer)
    expect(runtime.export).toHaveBeenCalledWith({ format: 'image/png' })
    await engine.unmount()
  })

  it('keeps document projection and viewport neutral at the adapter boundary', async () => {
    const { factory, runtime } = createFactory()
    const engine = factory.create()
    const document = createEmptyDocument({
      id: 'photocraft-document',
      name: 'PhotoCraft',
      width: 640,
      height: 480,
    })

    await engine.setDocument(document)
    await engine.mount({} as HTMLElement)
    engine.setViewport({ zoom: 0.8, pan: { x: 12, y: -4 } })

    expect(runtime.setDocument).toHaveBeenCalledWith(document)
    expect(runtime.setDocument.mock.calls[0]?.[0]).not.toBe(document)
    expect(runtime.setViewport).toHaveBeenCalledWith({ zoom: 0.8, pan: { x: 12, y: -4 } })
    expect(engine).not.toHaveProperty('getNativeEngine')
    expect(engine).not.toHaveProperty('nativeObject')
    await engine.unmount()
  })

  it('emits runtime failures as normalized error events', async () => {
    const runtime = createRuntime()
    runtime.export.mockRejectedValue(new Error('export failed'))
    const { factory } = createFactory(runtime)
    const engine = factory.create()
    const listener = vi.fn()
    engine.subscribe('error', listener)

    await expect(engine.export({ format: 'image/webp' })).rejects.toThrow('export failed')
    expect(listener).toHaveBeenCalledWith({ error: expect.any(Error) })
    await engine.unmount()
  })
})
