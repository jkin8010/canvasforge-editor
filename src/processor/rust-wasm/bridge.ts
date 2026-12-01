export interface RustWasmFacade {
  readonly version: string
  readonly supportsPngExport?: boolean
  inspectPng?(bytes: Uint8Array): Promise<{ width: number; height: number }>
  init(canvas?: HTMLCanvasElement): Promise<void>
  openDocument(document: string | Uint8Array): Promise<void>
  placeImage(name: string, bytes: Uint8Array, params?: unknown): Promise<unknown>
  execute(command: string, params?: unknown): Promise<unknown>
  render(options?: unknown): Promise<Uint8Array>
  export(options?: unknown): Promise<Uint8Array>
  exportSource?(source: Uint8Array, options?: unknown): Promise<Uint8Array>
  /** `.canvasforge` 打包：入参是 PackRequest 的 JSON 字符串。 */
  packProject?(requestJson: string): Promise<Uint8Array>
  /** `.canvasforge` 解包：返回结构化 JSON（成功或失败）。 */
  unpackProject?(bytes: Uint8Array): Promise<string>
  /**
   * E6.2b：16 位 PNG 解码。返回 Rust 侧 JSON（成功含 samplesBase64，失败含 code）。
   * 解析交给 `processor/png16` 的 `parsePng16Json`，这一层只转发字符串。
   */
  decodePng16Json?(bytes: Uint8Array): string
  /** M8：多帧 GIF 编码。入参是 GifRequest 的 JSON 字符串，返回结构化 JSON。 */
  exportGifJson?(requestJson: string): string
  /** M11：文档渲染为 PNG。入参是 RenderRequestSpec 的 JSON 字符串。 */
  renderDocumentJson?(requestJson: string): string
  process?(operation: unknown, source: Uint8Array, mask?: Uint8Array, originalSource?: Uint8Array): Promise<unknown>
  dispose(): Promise<void>
}

export type RustWasmFacadeLoader = () => Promise<RustWasmFacade>

export type RustWasmBridgeErrorCode =
  | 'FACADE_UNAVAILABLE'
  | 'INVALID_DOCUMENT'
  | 'DISPOSED'
  | 'NOT_INITIALIZED'
  | 'INVALID_COMMAND'
  | 'UNSUPPORTED_OPERATION'
  | 'WEBGPU_UNAVAILABLE'
  | 'WASM_ERROR'

export class RustWasmBridgeError extends Error {
  readonly name = 'RustWasmBridgeError'

  constructor(
    readonly code: RustWasmBridgeErrorCode,
    message: string,
    readonly cause?: unknown,
  ) {
    super(message)
  }
}

const unavailableLoader: RustWasmFacadeLoader = async () => {
  throw new RustWasmBridgeError(
    'FACADE_UNAVAILABLE',
    'The Rust/WASM Image Processor facade is not available in this runtime.',
  )
}

export class RustWasmBridge {
  private facade: RustWasmFacade | undefined
  private disposed = false

  constructor(private readonly loadFacade: RustWasmFacadeLoader = unavailableLoader) {}

  async init(canvas?: HTMLCanvasElement): Promise<{ version: string }> {
    this.assertNotDisposed()
    if (this.facade) {
      return { version: this.facade.version }
    }
    try {
      const facade = await this.loadFacade()
      await facade.init(canvas)
      this.facade = facade
      return { version: facade.version }
    } catch (error) {
      throw this.normalizeError(error)
    }
  }

  async openDocument(document: string | Uint8Array): Promise<void> {
    const normalized = this.normalizeDocument(document)
    try {
      await this.requireFacade().openDocument(normalized)
    } catch (error) {
      throw this.normalizeError(error)
    }
  }

  async execute(command: string, params?: unknown): Promise<unknown> {
    if (!command.trim()) {
      throw new RustWasmBridgeError('INVALID_COMMAND', 'A Rust/WASM processor command id is required.')
    }
    try {
      return await this.requireFacade().execute(command, params)
    } catch (error) {
      throw this.normalizeError(error)
    }
  }

  async placeImage(name: string, bytes: Uint8Array, params?: unknown): Promise<unknown> {
    try {
      return await this.requireFacade().placeImage(name, bytes, params)
    } catch (error) {
      throw this.normalizeError(error)
    }
  }

  async render(options?: unknown): Promise<Uint8Array> {
    try {
      return await this.requireFacade().render(options)
    } catch (error) {
      throw this.normalizeError(error)
    }
  }

  async export(options?: unknown): Promise<Uint8Array> {
    try {
      return await this.requireFacade().export(options)
    } catch (error) {
      throw this.normalizeError(error)
    }
  }

  async exportSource(source: Uint8Array, options?: unknown): Promise<Uint8Array> {
    try {
      const facade = this.requireFacade()
      if (!facade.exportSource) {
        throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM source-bound PNG export is unavailable in this module.')
      }
      return await facade.exportSource(source, options)
    } catch (error) {
      throw this.normalizeError(error)
    }
  }

  async process(operation: unknown, source: Uint8Array, mask?: Uint8Array, originalSource?: Uint8Array): Promise<unknown> {
    try {
      const facade = this.requireFacade()
      if (!facade.process) {
        throw new RustWasmBridgeError(
          'UNSUPPORTED_OPERATION',
          'Rust/WASM Image Processor processor ABI is unavailable.',
        )
      }
      return await facade.process(operation, source, mask, originalSource)
    } catch (error) {
      throw this.normalizeError(error)
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    if (this.facade) {
      await this.facade.dispose()
      this.facade = undefined
    }
  }

  private normalizeDocument(document: string | Uint8Array): string | Uint8Array {
    if (document instanceof Uint8Array) return document
    try {
      JSON.parse(document)
      return document
    } catch (error) {
      throw new RustWasmBridgeError('INVALID_DOCUMENT', 'Document input must be valid JSON.', error)
    }
  }

  private requireFacade(): RustWasmFacade {
    this.assertNotDisposed()
    if (!this.facade) {
      throw new RustWasmBridgeError('NOT_INITIALIZED', 'Rust/WASM Image Processor has not been initialized.')
    }
    return this.facade
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new RustWasmBridgeError('DISPOSED', 'Rust/WASM Image Processor bridge has already been disposed.')
    }
  }

  private normalizeError(error: unknown): RustWasmBridgeError {
    if (error instanceof RustWasmBridgeError) return error
    if (error instanceof Error && /webgpu/i.test(error.message)) {
      return new RustWasmBridgeError('WEBGPU_UNAVAILABLE', error.message, error)
    }
    return new RustWasmBridgeError('WASM_ERROR', 'Rust/WASM Image Processor operation failed.', error)
  }
}
