import { createRustWasmLoader, type RustWasmModule } from './loader.js'
import type { ProcessorOperation } from '../types.js'
import type { RustWasmAsset } from '../rust-wasm-backend.js'

type Request =
  | { type: 'init'; jsUrl?: string; wasmUrl?: string }
  | { type: 'process'; jobId: number; operation: ProcessorOperation; source: ArrayBuffer; mask?: ArrayBuffer; originalSource?: ArrayBuffer }
  | { type: 'export'; jobId: number; source: ArrayBuffer; format: string; quality?: number }
  | { type: 'pack-project'; jobId: number; requestJson: string }
  | { type: 'unpack-project'; jobId: number; bytes: ArrayBuffer }
  | { type: 'decode-png16'; jobId: number; bytes: ArrayBuffer }
  | { type: 'export-gif'; jobId: number; requestJson: string }
  | { type: 'render-document'; jobId: number; requestJson: string }
  | { type: 'dispose' }

const scope = self as unknown as {
  location: Location
  onmessage: ((event: MessageEvent<Request>) => void) | null
  postMessage(message: unknown, transfer?: Transferable[]): void
  close(): void
}
let facade: Awaited<ReturnType<ReturnType<typeof createRustWasmLoader>>> | undefined

scope.onmessage = async (event: MessageEvent<Request>) => {
  const request = event.data
  try {
    if (request.type === 'init') {
      // URL 由 Host 通过 init 消息传入：产物可能位于 `_next/static`（带 CDN 前缀）
      // 或任意 CDN 地址，硬编码站点根会让这些部署方式失效。
      const jsUrl = request.jsUrl ?? new URL('/rust_wasm_processor.js', self.location.origin).href
      const wasmUrl = request.wasmUrl ?? new URL('/rust_wasm_processor_bg.wasm', self.location.origin).href
      const load = createRustWasmLoader(async () => {
        // 同 processor.ts：URL 由 Host 决定，打包器不能静态解析。
        const dynamicImport = new Function('url', 'return import(url)') as (url: string) => Promise<RustWasmModule>
        return await dynamicImport(jsUrl)
      }, wasmUrl)
      facade = await load()
      await facade.init()
      scope.postMessage({ type: 'ready', version: facade.version })
      return
    }
    if (request.type === 'dispose') {
      await facade?.dispose()
      facade = undefined
      scope.close()
      return
    }
    if (!facade) throw new Error('Rust/WASM processor worker is not initialized.')
    if (request.type === 'process') {
      if (!facade.process) throw new Error('Rust/WASM processor operation ABI is unavailable.')
      const result = await facade.process(
        request.operation,
        new Uint8Array(request.source),
        request.mask ? new Uint8Array(request.mask) : undefined,
        request.originalSource ? new Uint8Array(request.originalSource) : undefined,
      ) as RustWasmAsset
      const bytes = copyBuffer(result.bytes)
      scope.postMessage({ type: 'result', jobId: request.jobId, result: { ...result, bytes } }, [bytes])
      return
    }
    if (request.type === 'pack-project') {
      if (!facade.packProject) throw new Error('Rust/WASM project pack ABI is unavailable.')
      const packed = await facade.packProject(request.requestJson)
      const buffer = copyBuffer(packed)
      // 用 `exported` 而不是 `result`：前者在客户端直接解析成 `Uint8Array`，
      // 后者会被包成资产对象，调用方拿到的是 `{bytes,...}` 而不是字节。
      scope.postMessage({ type: 'exported', jobId: request.jobId, bytes: buffer }, [buffer])
      return
    }
    if (request.type === 'unpack-project') {
      if (!facade.unpackProject) throw new Error('Rust/WASM project unpack ABI is unavailable.')
      const text = await facade.unpackProject(new Uint8Array(request.bytes))
      scope.postMessage({ type: 'unpacked', jobId: request.jobId, text })
      return
    }
    if (request.type === 'render-document') {
      if (!facade.renderDocumentJson) throw new Error('Rust/WASM render ABI is unavailable.')
      const json = facade.renderDocumentJson(request.requestJson)
      scope.postMessage({ type: 'rendered', jobId: request.jobId, json })
      return
    }
    if (request.type === 'export-gif') {
      if (!facade.exportGifJson) throw new Error('Rust/WASM GIF export ABI is unavailable.')
      const json = facade.exportGifJson(request.requestJson)
      scope.postMessage({ type: 'gif', jobId: request.jobId, json })
      return
    }
    if (request.type === 'decode-png16') {
      if (!facade.decodePng16Json) throw new Error('Rust/WASM 16-bit PNG decode ABI is unavailable.')
      const json = facade.decodePng16Json(new Uint8Array(request.bytes))
      scope.postMessage({ type: 'png16', jobId: request.jobId, json })
      return
    }
    if (!facade.exportSource) throw new Error('Rust/WASM source-bound export ABI is unavailable.')
    const bytes = await facade.exportSource(new Uint8Array(request.source), {
      format: request.format,
      ...(request.quality === undefined ? {} : { quality: request.quality }),
    })
    const buffer = copyBuffer(bytes)
    scope.postMessage({ type: 'exported', jobId: request.jobId, bytes: buffer }, [buffer])
  } catch (error) {
    if ('jobId' in request) {
      scope.postMessage({
        type: 'error',
        jobId: request.jobId,
        message: error instanceof Error ? error.message : String(error),
        name: error instanceof Error ? error.name : 'Error',
      })
    } else {
      scope.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }
}

function copyBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}
