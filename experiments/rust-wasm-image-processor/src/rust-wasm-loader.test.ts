import { describe, expect, it } from 'vitest'

import { RustWasmBridge } from './rust-wasm-bridge.js'
import { createRustWasmLoader, type RustWasmInstance } from './rust-wasm-loader.js'

function fakeModule(withIo = false) {
  class FakeFacade implements RustWasmInstance {
    init() {
      return JSON.stringify({ apiVersion: 'canvasforge.rust.wasm.processor.v1', kind: 'ready', version: '0.1.0' })
    }

    request(source: string) {
      const request = JSON.parse(source) as { op: string; render?: { width: number; height: number } }
      if (request.op === 'createDocument') return JSON.stringify({ kind: 'documentCreated' })
      if (request.op === 'render') {
        const size = (request.render?.width ?? 1) * (request.render?.height ?? 1) * 4
        return JSON.stringify({ kind: 'render', render: { rgba8: Array.from({ length: size }, () => 255) } })
      }
      return JSON.stringify({ kind: 'commandResult', result: { ok: true } })
    }

    dispose() {}
  }
  if (withIo) {
    Object.assign(FakeFacade.prototype, {
      import_document: () => JSON.stringify({ kind: 'documentImported' }),
      place_image: () => JSON.stringify({ kind: 'commandResult', result: { layer: 7 } }),
      export_document: () => new Uint8Array([137, 80, 78, 71]),
      process_image: (_name: string, _bytes: Uint8Array, operation: string) => {
        const parsed = JSON.parse(operation) as { kind: string }
        if (parsed.kind !== 'rasterize') throw new Error('unsupported')
        return new Uint8Array([137, 80, 78, 71])
      },
      process_mask: (_name: string, _source: Uint8Array, _mask: Uint8Array, operation: string) => {
        const parsed = JSON.parse(operation) as { kind: string }
        if (parsed.kind !== 'mask' && parsed.kind !== 'mask-combine') throw new Error('unsupported')
        return new Uint8Array([137, 80, 78, 71])
      },
    })
  }
  return { WasmFacade: FakeFacade }
}

describe('createRustWasmLoader', () => {
  it('adapts the Rust JSON ABI to RustWasmBridge', async () => {
    const bridge = new RustWasmBridge(createRustWasmLoader(async () => fakeModule()))
    await expect(bridge.init()).resolves.toEqual({ version: '0.1.0' })
    await bridge.openDocument(JSON.stringify({ width: 8, height: 6 }))
    await expect(bridge.render({ width: 8, height: 6 })).resolves.toHaveLength(8 * 6 * 4)
    await expect(bridge.execute('file.new', {})).resolves.toEqual({ ok: true })
  })

  it('returns a structured unsupported error for export before the export milestone', async () => {
    const bridge = new RustWasmBridge(createRustWasmLoader(async () => fakeModule()))
    await bridge.init()
    await expect(bridge.export()).rejects.toMatchObject({
      code: 'UNSUPPORTED_OPERATION',
    })
  })

  it('uses the direct byte ABI for image import and export', async () => {
    const bridge = new RustWasmBridge(createRustWasmLoader(async () => fakeModule(true)))
    await bridge.init()
    await bridge.openDocument(new Uint8Array([137, 80, 78, 71]))
    await expect(bridge.export({ name: 'image.png' })).resolves.toEqual(new Uint8Array([137, 80, 78, 71]))
  })

  it('uses the direct byte ABI for placing an embedded image', async () => {
    const bridge = new RustWasmBridge(createRustWasmLoader(async () => fakeModule(true)))
    await bridge.init()
    await expect(bridge.placeImage('embedded.png', new Uint8Array([1, 2, 3]), { center: [4, 4] }))
      .resolves.toEqual({ layer: 7 })
  })

  it('exposes the first rasterize processor ABI when the module provides it', async () => {
    const bridge = new RustWasmBridge(createRustWasmLoader(async () => fakeModule(true)))
    await bridge.init()
    await expect(bridge.process({ kind: 'rasterize', input: {
      source: { width: 4, height: 5 },
    } }, new Uint8Array([1, 2, 3]))).resolves.toMatchObject({
      width: 4,
      height: 5,
      mimeType: 'image/png',
    })
  })

  it('routes mask combines through the dual payload mask ABI', async () => {
    const calls: Array<{ kind: string; operation?: string }> = []
    const module = fakeModule(true)
    // 记录 mask-combine 实际送进 facade 的 JSON（载荷槽位是 base→source、other→mask）。
    Object.assign(module.WasmFacade.prototype, {
      process_mask: (_name: string, _source: Uint8Array, _mask: Uint8Array, operation: string) => {
        calls.push(JSON.parse(operation) as { kind: string; operation?: string })
        return new Uint8Array([137, 80, 78, 71])
      },
    })
    const bridge = new RustWasmBridge(createRustWasmLoader(async () => module))
    await bridge.init()
    await expect(bridge.process({ kind: 'mask-combine', input: {
      base: { width: 7, height: 3 },
      other: { width: 7, height: 3 },
      operation: 'subtract',
    } }, new Uint8Array([1]), new Uint8Array([2]))).resolves.toMatchObject({
      width: 7,
      height: 3,
      mimeType: 'image/png',
    })
    expect(calls).toEqual([{ kind: 'mask-combine', operation: 'subtract' }])
  })

  it('rejects a mask combine without the second mask payload', async () => {
    const bridge = new RustWasmBridge(createRustWasmLoader(async () => fakeModule(true)))
    await bridge.init()
    await expect(bridge.process({ kind: 'mask-combine', input: {
      base: { width: 7, height: 3 },
      other: { width: 7, height: 3 },
      operation: 'union',
    } }, new Uint8Array([1]))).rejects.toMatchObject({ code: 'INVALID_DOCUMENT' })
  })

  it('forwards a multi channel selection to the processor', async () => {
    let received: unknown
    const module = fakeModule(true)
    Object.assign(module.WasmFacade.prototype, {
      process_image: (_name: string, _bytes: Uint8Array, operation: string) => {
        received = JSON.parse(operation)
        return new Uint8Array([137, 80, 78, 71])
      },
    })
    const bridge = new RustWasmBridge(createRustWasmLoader(async () => module))
    await bridge.init()
    await bridge.process({ kind: 'channel', input: {
      source: { width: 2, height: 2 },
      channel: 'red',
      channels: ['red', 'green'],
    } }, new Uint8Array([1]))
    expect(received).toEqual({ kind: 'channel', channel: 'red', channels: ['red', 'green'] })
  })

  it('passes source and mask bytes through the mask processor ABI', async () => {
    const bridge = new RustWasmBridge(createRustWasmLoader(async () => fakeModule(true)))
    await bridge.init()
    await expect(bridge.process({ kind: 'mask', input: {
      source: { width: 4, height: 5 },
      mask: { width: 4, height: 5 },
      mode: 'luminance',
      inverted: true,
    } }, new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6]))).resolves.toMatchObject({
      width: 4,
      height: 5,
      mimeType: 'image/png',
    })
  })
})
