import { describe, expect, it } from 'vitest'

import { RustWasmBridge, RustWasmBridgeError } from './rust-wasm-bridge.js'

describe('RustWasmBridge', () => {
  it('returns a structured error when the upstream Web App has no JS facade', async () => {
    const bridge = new RustWasmBridge()

    await expect(bridge.init()).rejects.toMatchObject<Partial<RustWasmBridgeError>>({
      code: 'FACADE_UNAVAILABLE',
    })
  })

  it('rejects invalid JSON before calling the wasm facade', async () => {
    const bridge = new RustWasmBridge(async () => ({
      version: 'test',
      init: async () => undefined,
      openDocument: async () => undefined,
      execute: async () => undefined,
      render: async () => new Uint8Array(),
      export: async () => new Uint8Array(),
      dispose: async () => undefined,
    }))

    await expect(bridge.openDocument('{invalid')).rejects.toMatchObject<Partial<RustWasmBridgeError>>({
      code: 'INVALID_DOCUMENT',
    })
  })

  it('rejects operations after dispose', async () => {
    const bridge = new RustWasmBridge(async () => ({
      version: 'test',
      init: async () => undefined,
      openDocument: async () => undefined,
      execute: async () => undefined,
      render: async () => new Uint8Array(),
      export: async () => new Uint8Array(),
      dispose: async () => undefined,
    }))

    await bridge.dispose()

    await expect(bridge.render()).rejects.toMatchObject<Partial<RustWasmBridgeError>>({
      code: 'DISPOSED',
    })
  })

  it('normalizes initialization failures as WASM errors', async () => {
    const bridge = new RustWasmBridge(async () => {
      throw new Error('wasm initialization failed')
    })

    await expect(bridge.init()).rejects.toMatchObject<Partial<RustWasmBridgeError>>({
      code: 'WASM_ERROR',
    })
  })

  it('maps WebGPU failures to a capability error', async () => {
    const bridge = new RustWasmBridge(async () => {
      throw new Error('WebGPU adapter unavailable')
    })

    await expect(bridge.init()).rejects.toMatchObject<Partial<RustWasmBridgeError>>({
      code: 'WEBGPU_UNAVAILABLE',
    })
  })

  it('allows dispose to be called more than once', async () => {
    let disposeCalls = 0
    const bridge = new RustWasmBridge(async () => ({
      version: 'test',
      init: async () => undefined,
      openDocument: async () => undefined,
      execute: async () => undefined,
      render: async () => new Uint8Array(),
      export: async () => new Uint8Array(),
      dispose: async () => {
        disposeCalls += 1
      },
    }))

    await bridge.init()
    await bridge.dispose()
    await bridge.dispose()

    expect(disposeCalls).toBe(1)
  })
})
