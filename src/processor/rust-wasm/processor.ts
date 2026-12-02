import { RustWasmImageProcessor, type ImageProcessor } from '../image-processor.js'
import { rasterBytes } from '../raster-input.js'
import type { RustWasmAsset } from '../rust-wasm-backend.js'
import type {
  AssetResult,
  ProcessorOperation,
  ProcessorCapability,
  RustWasmProcessorBackend,
} from '../types.js'
import type { ExportInput } from '../types.js'
import {
  createRustWasmLoader,
  type RustWasmModule,
} from './loader.js'
import type { RustWasmFacade } from './bridge.js'

/**
 * Rus/WASM 处理器的加载参数。
 *
 * ## `wasmUrl` 为什么必须可配
 *
 * 早先实现硬编码 `new URL('/rust_wasm_processor_bg.wasm', origin)`，即放在站点根路径。
 * 这要求 Host 把 16.7MB 的产物放进 `public/`——而 `public/` **不经过 Next 的
 * `assetPrefix`**，生产环境无法跟随 `.next/` 上传到 CDN。
 *
 * 传入 `wasmUrl` 后，Host 可以把产物放进 `_next/static/`（自动带 CDN 前缀），
 * 或用任意 CDN 地址。
 */
export interface RustWasmProcessorOptions {
  /**
   * `.wasm` 文件的 URL。
   *
   * 缺省回退到站点根的 `/rust_wasm_processor_bg.wasm`（兼容 Playground）。
   */
  readonly wasmUrl?: string | URL
  /**
   * `wasm-bindgen` 胶水 JS 的 URL；缺省按 `wasmUrl` 同目录推导。
   *
   * 该文件负责实例化与类型转换，缺了它 `.wasm` 无法加载。
   */
  readonly jsUrl?: string | URL
}

/**
 * 创建 Rust/WASM 图像处理器。
 *
 * 由 Host 调用，再把结果作为 `processor` 传给 `EditorWorkspace`。
 *
 * ```ts
 * const processor = createRustWasmProcessor({
 *   wasmUrl: '/_next/static/rust-wasm/rust_wasm_processor_bg.wasm',
 * })
 * ```
 *
 * 未初始化时 `capabilities` 为空，编辑器会据此禁用依赖像素处理的功能
 * （导出、滤镜、局部网格等）而不是静默失败。
 */
export function createRustWasmProcessor(options: RustWasmProcessorOptions = {}): ImageProcessor {
  return new RustWasmImageProcessor(createRustWasmProcessingBackend(options), {})
}

/**
 * 导出 backend 工厂：Host 需要在自己的层包装它（例如 Playground 的状态跟踪、
 * 或宿主应用的错误上报），而不是被迫复制整套操作映射。
 */
export function createRustWasmProcessingBackend(options: RustWasmProcessorOptions = {}): RustWasmProcessorBackend {
  let host: RustWasmWorkerClient | undefined
  let generation = 0
  const capabilities = new Set<ProcessorCapability>([
    'rasterize',
    'filter',
    'channel',
    'brush',
    'mask',
    'mask-combine',
    'mask-refine',
    // SEL-WASM-01：选区预览走 Rust/WASM（复用既有 selection-* kind）。
    'selection-combine',
    'selection-refine',
    'solid-key',
    'decontaminate-color',
    'guided-matting',
    // CUT-07-MASKFILTER-01：掩版模糊/锐化（Rust 实现）。
    'mask-blur',
    'mask-sharpen',
    'png-trim',
    'png-metadata',
    'png16-decode',
    'gif-export',
    'render-document',
    'image-metadata',
    'png-metadata-write',
    'apng-info',
    'apng-frames',
    'apng-trim',
    'apng-align',
    'apng-export',
    'apng-encode',
    'apng-encode-stream',
    'local-warp',
    // TEX-01：对象贴图合成走 Rust 权威路径。
    'texture-composite',
  ])
  // WARP-02/03：局部网格变形走 Rust 权威路径（Canvas 预览只是低延迟近似）。
  // 注意：不要把注释夹在 'apng-encode-stream' 与 'local-warp' 两个字符串字面量之间 ——
  // 生产构建的压缩器会把相邻字符串常量折叠成对象键序列，夹注释会改变折叠结果。
  const backend: RustWasmProcessorBackend = {
    get version() { return host?.version ?? 'canvasforge.rust.wasm.processor.pending' },
    capabilities,
    async initialize() {
      // 注意：`host` 存在不代表能力已注册——并发初始化时先到的调用会设置 host，
      // 后到的会在这里提前返回，导致 `export` 永远加不上。
      // 因此以 `capabilities` 为准判断是否已完成。
      if (capabilities.has('export')) return
      if (!host) {
        // `jsUrl` 缺省时按 `wasmUrl` 同目录推导：两者由 `wasm-bindgen` 成对产出，
        // 放在同一目录是常态。不推导的话 Worker 会去站点根找胶水文件而 404，
        // 表现为 "Failed to fetch dynamically imported module"。
        const wasmUrl = options.wasmUrl ? String(options.wasmUrl) : undefined
        const jsUrl = options.jsUrl
          ? String(options.jsUrl)
          : wasmUrl
            ? wasmUrl.replace(/_bg\.wasm(\?.*)?$/, '.js')
            : undefined
        host = new RustWasmWorkerClient({
          ...(wasmUrl ? { wasmUrl } : {}),
          ...(jsUrl ? { jsUrl } : {}),
        })
        await host.initialize()
      }
      capabilities.add('export')
    },
    async process(operation: ProcessorOperation): Promise<AssetResult> {
      if (!host?.process) throw new Error('Rust/WASM processor is not initialized')
      const requestGeneration = generation
      // 与 `createRustWasmProcessorBackend` 共用同一个归一化入口：文档模型允许
      // `image/svg+xml` 资产（新建遮罩 / test selection / legacy 导入），而 Rust 两套
      // 解码入口都只认栅格格式；PNG 会在签名处短路，不受影响。
      // `mask-combine` / `selection-combine` 的主载荷叫 `base`；其余 kind 是 `source`。
      const sourceInput = operation.kind === 'apng-encode' || operation.kind === 'apng-encode-begin' || operation.kind === 'apng-encode-add-frame' || operation.kind === 'apng-encode-finish' || operation.kind === 'apng-encode-cancel'
        ? undefined
        : operation.kind === 'mask-combine' || operation.kind === 'selection-combine'
          ? operation.input.base
          : operation.input.source
      // 元信息检查必须保留原始容器（JPEG APP1/Exif、PNG eXIf），不得先光栅化成 PNG。
      const metadataOperation = operation.kind === 'png-metadata' || operation.kind === 'image-metadata' || operation.kind === 'png-metadata-write' || operation.kind === 'apng-info' || operation.kind === 'apng-frames' || operation.kind === 'apng-trim' || operation.kind === 'apng-align' || operation.kind === 'apng-export'
      const source = operation.kind === 'apng-encode' || operation.kind === 'apng-encode-begin' || operation.kind === 'apng-encode-add-frame' || operation.kind === 'apng-encode-finish' || operation.kind === 'apng-encode-cancel'
        ? new Uint8Array()
        : metadataOperation
          ? new Uint8Array(await sourceInput!.blob.arrayBuffer())
          : await rasterBytes(sourceInput!)
      // WARP：mask 限定受影响像素；缺省表示整图受网格影响。
      const mask = operation.kind === 'texture-composite' && operation.input.mask
        ? await rasterBytes(operation.input.mask)
        : operation.kind === 'local-warp' && operation.input.mask
        ? await rasterBytes(operation.input.mask)
        : (operation.kind === 'mask-combine' || operation.kind === 'selection-combine') && operation.input.other
        ? await rasterBytes(operation.input.other)
        : (operation.kind === 'mask' || operation.kind === 'decontaminate-color' || operation.kind === 'guided-matting') && operation.input.mask
          ? await rasterBytes(operation.input.mask)
          : undefined
      const originalSource = operation.kind === 'brush' && operation.input.originalSource
        ? await rasterBytes(operation.input.originalSource)
        : undefined
      assertGeneration(requestGeneration, generation)
      const result = await host.process(operation, source, mask, originalSource)
      assertGeneration(requestGeneration, generation)
      return {
        assetId: result.assetId ?? sourceInput?.assetId ?? `processed-${Date.now()}`,
        blob: new Blob([copyBytes(result.bytes)], { type: result.mimeType }),
        width: result.width,
        height: result.height,
        mimeType: result.mimeType,
        sourceOperation: operation.kind,
        metadata: result.metadata,
      }
    },
    async renderDocument(requestJson: string): Promise<string> {
      if (!host) throw new Error('Rust/WASM processor is not initialized')
      const requestGeneration = generation
      const result = await host.renderDocument(requestJson)
      assertGeneration(requestGeneration, generation)
      return result
    },

    async exportGif(requestJson: string): Promise<string> {
      if (!host) throw new Error('Rust/WASM processor is not initialized')
      const requestGeneration = generation
      const result = await host.exportGif(requestJson)
      assertGeneration(requestGeneration, generation)
      return result
    },

    async decodePng16(source: Uint8Array): Promise<string> {
      if (!host) throw new Error('Rust/WASM processor is not initialized')
      const requestGeneration = generation
      const result = await host.decodePng16(source)
      assertGeneration(requestGeneration, generation)
      return result
    },

    async export(input: ExportInput): Promise<Blob> {
      if (!host) throw new Error('Rust/WASM processor is not initialized')
      const requestGeneration = generation
      const source = await rasterBytes(input.source)
      assertGeneration(requestGeneration, generation)
      const bytes = await host.export(source, input.format, input.quality)
      assertGeneration(requestGeneration, generation)
      return new Blob([copyBytes(bytes)], { type: input.format })
    },
    async packProject(requestJson: string): Promise<Uint8Array> {
      if (!host) throw new Error('Rust/WASM processor is not initialized')
      return await host.packProject(requestJson)
    },
    async unpackProject(bytes: Uint8Array): Promise<string> {
      if (!host) throw new Error('Rust/WASM processor is not initialized')
      return await host.unpackProject(bytes)
    },
    cancelPending(reason) { generation++; host?.cancelPending(reason) },
    async dispose() {
      await host?.dispose()
      host = undefined
    },
  }
  // 故障注入与状态跟踪是 Playground 的调试能力，不进库：
  // Host 若需要，可在自己的层包装 processor，而不是让库感知调试开关。
  return backend
}

export async function inspectPngWithRust(
  bytes: Uint8Array,
  options: RustWasmProcessorOptions = {},
): Promise<{ width: number; height: number }> {
  const facade = await loadRustWasmFacade(options)
  try {
    if (!facade.inspectPng) throw new Error('Rust/WASM PNG decoder is unavailable; rebuild the WASM artifact.')
    return await facade.inspectPng(bytes)
  } finally {
    await facade.dispose()
  }
}

async function loadRustWasmFacade(options: RustWasmProcessorOptions = {}): Promise<RustWasmFacade> {
  const load = createRustWasmLoader(async () => {
    // 原先硬编码 `../experiments/...`：那是仓库内路径，**发布到 npm 后不存在**，
    // 导致 `inspectPngWithRust` 在 Host 侧必然失败。改为由 Host 传入，
    // 缺省回退到站点根（与 wasmUrl 一致的约定）。
    const jsUrl = options.jsUrl
      ? String(options.jsUrl)
      : new URL('/rust_wasm_processor.js', window.location.origin).href
    // 用 `new Function` 包一层：打包器（Turbopack/webpack）会把 `import(variable)`
    // 当成**构建期可解析**的动态导入并报 `Can't resolve <dynamic>`。
    // 这里的 URL 完全由运行时决定（`_next/static` 或 CDN），必须在浏览器里解析。
    const dynamicImport = new Function('url', 'return import(url)') as (url: string) => Promise<RustWasmModule>
    return await dynamicImport(jsUrl)
  }, options.wasmUrl
    ? String(options.wasmUrl)
    : new URL('/rust_wasm_processor_bg.wasm', window.location.origin))
  const facade = await load()
  await facade.init()
  return facade
}

/** 工作线程可能返回的载荷：资产、原始字节，或解包后的 JSON 文本。 */
type WorkerResponse = RustWasmAsset | Uint8Array | string

interface WorkerPending {
  resolve(value: WorkerResponse): void
  reject(error: Error): void
}

class RustWasmWorkerClient {
  readonly version = 'canvasforge.rust.wasm.processor.worker.v1'
  constructor(private readonly urls: { readonly jsUrl?: string; readonly wasmUrl?: string } = {}) {}
  private readonly pending = new Map<number, WorkerPending>()
  private nextJobId = 1
  private worker: Worker | undefined
  private ready: Promise<void> | undefined

  private ensureReady(): Promise<void> {
    if (this.ready) return this.ready
    // 指向编译后的 `worker.js`：`new URL` 由 Turbopack/webpack 在**构建期**解析，
    // 写成 `.ts` 会在发布包里找不到文件（dist 里只有 .js），
    // 表现为 "Module not found: Can't resolve './rust-wasm-worker.ts'"。
    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
    this.worker = worker
    this.ready = new Promise<void>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<Record<string, unknown>>) => {
        if (this.worker !== worker) return
        const message = event.data
        if (message.type === 'ready') {
          resolve()
          return
        }
        if (message.type === 'error' && typeof message.jobId !== 'number') {
          reject(new Error(String(message.message ?? 'Rust/WASM worker initialization failed.')))
          return
        }
        const jobId = message.jobId
        if (typeof jobId !== 'number') return
        const pending = this.pending.get(jobId)
        if (!pending) return
        this.pending.delete(jobId)
        if (message.type === 'error') {
          const error = new Error(String(message.message ?? 'Rust/WASM worker failed.'))
          error.name = typeof message.name === 'string' ? message.name : 'Error'
          pending.reject(error)
        } else if (message.type === 'result') {
          const result = message.result as Omit<RustWasmAsset, 'bytes'> & { bytes: ArrayBuffer }
          pending.resolve({ ...result, bytes: new Uint8Array(result.bytes) })
        } else if (message.type === 'exported' && message.bytes instanceof ArrayBuffer) {
          pending.resolve(new Uint8Array(message.bytes))
        } else if (message.type === 'unpacked' && typeof message.text === 'string') {
          pending.resolve(message.text)
        } else if (message.type === 'png16' && typeof message.json === 'string') {
          pending.resolve(message.json)
        } else if (message.type === 'gif' && typeof message.json === 'string') {
          pending.resolve(message.json)
        } else if (message.type === 'rendered' && typeof message.json === 'string') {
          pending.resolve(message.json)
        }
      }
      worker.onerror = (event) => {
        if (this.worker !== worker) return
        const error = new Error(event.message || 'Rust/WASM worker crashed.')
        reject(error)
        for (const pending of this.pending.values()) pending.reject(error)
        this.pending.clear()
        worker.terminate()
        this.worker = undefined
        this.ready = undefined
      }
    })
    worker.postMessage({ type: 'init', jsUrl: this.urls.jsUrl, wasmUrl: this.urls.wasmUrl })
    this.ready.catch(() => {
      if (this.worker === worker) {
        worker.terminate()
        this.worker = undefined
        this.ready = undefined
      }
    })
    return this.ready
  }

  async initialize(): Promise<void> {
    await this.ensureReady()
  }

  async process(operation: ProcessorOperation, source: Uint8Array, mask?: Uint8Array, originalSource?: Uint8Array): Promise<RustWasmAsset> {
    const jobId = this.nextJobId++
    const sourceBuffer = copyBytes(source)
    const maskBuffer = mask ? copyBytes(mask) : undefined
    const originalBuffer = originalSource ? copyBytes(originalSource) : undefined
    return await this.request<RustWasmAsset>({
      type: 'process', jobId, operation, source: sourceBuffer, mask: maskBuffer, originalSource: originalBuffer,
    }, [sourceBuffer, ...(maskBuffer ? [maskBuffer] : []), ...(originalBuffer ? [originalBuffer] : [])])
  }

  /** M11：文档渲染，返回 Rust 侧结构化 JSON。 */
  async renderDocument(requestJson: string): Promise<string> {
    const jobId = this.nextJobId++
    return await this.request<string>({ type: 'render-document', jobId, requestJson }, [])
  }

  /** M8：多帧 GIF 编码，返回 Rust 侧结构化 JSON。 */
  async exportGif(requestJson: string): Promise<string> {
    const jobId = this.nextJobId++
    return await this.request<string>({ type: 'export-gif', jobId, requestJson }, [])
  }

  /** E6.2b：16 位 PNG 解码，返回 Rust 侧结构化 JSON。 */
  async decodePng16(bytes: Uint8Array): Promise<string> {
    const jobId = this.nextJobId++
    const buffer = copyBytes(bytes)
    return await this.request<string>({ type: 'decode-png16', jobId, bytes: buffer }, [buffer])
  }

  async export(source: Uint8Array, format: string, quality?: number): Promise<Uint8Array> {
    const jobId = this.nextJobId++
    const sourceBuffer = copyBytes(source)
    return await this.request<Uint8Array>(
      // `quality` 只对 JPEG 有意义；无损格式传了也会被 Rust 侧忽略。
      { type: 'export', jobId, source: sourceBuffer, format, ...(quality === undefined ? {} : { quality }) },
      [sourceBuffer],
    )
  }

  /** 打包 `.mopng`：返回容器字节。 */
  async packProject(requestJson: string): Promise<Uint8Array> {
    const jobId = this.nextJobId++
    return await this.request<Uint8Array>({ type: 'pack-project', jobId, requestJson }, [])
  }

  /** 解开 `.mopng`：返回结构化 JSON 文本。 */
  async unpackProject(bytes: Uint8Array): Promise<string> {
    const jobId = this.nextJobId++
    const buffer = copyBytes(bytes)
    return await this.request<string>({ type: 'unpack-project', jobId, bytes: buffer }, [buffer])
  }

  cancelPending(reason = 'Processor job canceled'): void {
    if (this.pending.size === 0) return
    for (const [jobId, pending] of this.pending) {
      pending.reject(abortError(reason))
    }
    this.pending.clear()
    this.worker?.terminate()
    this.worker = undefined
    this.ready = undefined
  }

  async dispose(): Promise<void> {
    this.cancelPending('Processor disposed')
    this.worker?.terminate()
    this.worker = undefined
    this.ready = undefined
  }

  private request<T extends WorkerResponse>(message: Record<string, unknown>, transfer: Transferable[]): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const jobId = message.jobId as number
      this.pending.set(jobId, { resolve: (value) => resolve(value as T), reject })
      void this.ensureReady().then(() => {
        if (!this.pending.has(jobId)) return
        if (!this.worker) throw new Error('Rust/WASM worker stopped before dispatch.')
        this.worker.postMessage(message, transfer)
      }).catch((error: unknown) => {
        if (!this.pending.has(jobId)) return
        this.pending.delete(jobId)
        reject(error instanceof Error ? error : new Error(String(error)))
      })
    })
  }
}

function assertGeneration(request: number, current: number): void {
  if (request === current) return
  throw abortError('Processor target changed before the operation completed.')
}

function abortError(message: string): Error {
  const error = new Error(message)
  error.name = 'AbortError'
  return error
}

function copyBytes(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}
