import {
  RustWasmBridgeError,
  type RustWasmFacadeLoader,
  type RustWasmFacade,
} from './bridge.js'
import type { ProcessorOperation } from '../types.js'

export interface RustWasmInstance {
  init(): string
  request(request: string): string
  import_document?: (name: string, bytes: Uint8Array) => string
  inspect_png?: (bytes: Uint8Array) => string
  /** E6.2b：16 位 PNG 解码，返回结构化 JSON。 */
  decode_png16_json?: (bytes: Uint8Array) => string
  /** M8：多帧 GIF 编码（模块级自由函数）。 */
  export_gif_document_json?: (requestJson: string) => string
  /** M11：文档渲染（模块级自由函数）。 */
  render_document_json?: (requestJson: string) => string
  place_image?: (name: string, bytes: Uint8Array, params: string) => string
  export_document?: (name: string) => Uint8Array
  export_image?: (name: string, bytes: Uint8Array) => Uint8Array
  /** 转码导出：`quality` 仅对 JPEG 生效（1–100）。 */
  pack_project?: (request: string) => Uint8Array
  unpack_project?: (bytes: Uint8Array) => string
  export_image_as?: (
    name: string,
    bytes: Uint8Array,
    format: string,
    quality?: number,
  ) => Uint8Array
  process_image?: (name: string, bytes: Uint8Array, operation: string) => Uint8Array
  /** CUT-07-MASKFILTER-01：掩版滤镜 ABI（Rust 侧参数仍会再次夹取）。 */
  blur_mask?: (bytes: Uint8Array, radiusPx: number) => Uint8Array
  sharpen_mask?: (bytes: Uint8Array, amount: number, radiusPx: number) => Uint8Array
  /** E5-PNGTRIM-01：Alpha 透明边界（返回结构化 JSON）。 */
  trim_png_bounds?: (bytes: Uint8Array, threshold: number, padding: number) => string
  /** E5-PNGMETA-01：PNG chunk/CRC/元信息（结构化 JSON）。 */
  png_metadata?: (bytes: Uint8Array) => string
  /** E5-METADATA-02：PNG/JPEG + Exif/TIFF 统一元信息。 */
  image_metadata?: (bytes: Uint8Array) => string
  /** E5-METADATA-04：PNG 元数据写回。 */
  png_set_metadata?: (bytes: Uint8Array, edits: string) => string
  /** E6-APNG-01：APNG 容器/帧信息（结构化 JSON）。 */
  apng_info?: (bytes: Uint8Array) => string
  /** E6-APNG-02：APNG 帧解码/合成。 */
  apng_frames?: (bytes: Uint8Array) => string
  /** E6-APNG-03：APNG 帧批量 Trim。 */
  apng_trim?: (bytes: Uint8Array, options: string) => string
  /** APNG-D73-01：参考帧固定锚点对齐。 */
  apng_align?: (bytes: Uint8Array, options: string) => string
  /** E6-APNG-04：APNG 导出（loop 参数）。 */
  apng_export?: (bytes: Uint8Array, options: string) => string
  /** VIDEO-01：帧序列 → APNG 编码。 */
  apng_encode?: (request: string) => string
  /** VIDEO-05：流式 APNG 编码会话。 */
  apng_encode_begin?: (request: string) => string
  apng_encode_add_frame?: (request: string) => string
  apng_encode_finish?: (request: string) => string
  apng_encode_cancel?: (request: string) => string
  /** WARP-03：规则网格局部重采样（结构化 JSON 请求 → 结构化 JSON 响应）。 */
  local_warp?: (request: string) => string
  /** WARP-03：局部重采样 → RGBA8（Native/WASM 逐像素对拍用）。 */
  local_warp_rgba?: (request: string) => string
  /** WARP-03：Warp 能力描述 JSON（算法版本/协议版本/边界模式/错误码）。 */
  local_warp_capabilities?: () => string
  /** TEX-01：对象贴图合成（结构化 JSON 请求 → 结构化 JSON 响应）。 */
  texture_compose?: (request: string) => string
  /**
   * TEX-01：**裸 RGBA** 贴图合成。
   *
   * 跳过 PNG 解码/编码，实测比 `texture_compose` 快 1.4–1.55×
   * （见 `docs/04-editor-architecture/perf-large-image-2026-10-30.md`）。
   */
  texture_compose_rgba?: (request: string) => string
  /** TEX-01：贴图能力描述 JSON。 */
  texture_capabilities?: () => string
  process_brush?: (name: string, current: Uint8Array, original: Uint8Array, operation: string) => Uint8Array
  process_mask?: (name: string, source: Uint8Array, mask: Uint8Array, operation: string) => Uint8Array
  process_decontaminate?: (name: string, source: Uint8Array, mask: Uint8Array, operation: string) => Uint8Array
  process_guided_matting?: (name: string, source: Uint8Array, mask: Uint8Array, operation: string) => Uint8Array
  dispose(): void
}

export interface RustWasmModule {
  default?: (moduleOrPath?: unknown) => Promise<unknown>
  WasmFacade: new () => RustWasmInstance
  /**
   * wasm-bindgen 的 **free function** 导出（不在 `WasmFacade` 类上）。
   *
   * 目前 `local_warp` 系列走这条路径：它们是 `#[wasm_bindgen] pub fn`，
   * 生成在模块顶层而不是 `WasmFacade` 的方法里。必须在 loader 里显式并入实例，
   * 否则 `instance.local_warp` 恒为 `undefined`，能力判断会静默失败（"ABI 不可用"）。
   */
  local_warp?: (request: string) => string
  local_warp_rgba?: (request: string) => string
  local_warp_capabilities?: () => string
  texture_compose?: (request: string) => string
  texture_compose_rgba?: (request: string) => string
  texture_capabilities?: () => string
  /** E6.2b：16 位 PNG 解码；同样是模块级自由函数。 */
  decode_png16_json?: (bytes: Uint8Array) => string
  /** M8：多帧 GIF 编码；同样是模块级自由函数。 */
  export_gif_document_json?: (requestJson: string) => string
  /** M11：文档渲染；同样是模块级自由函数。 */
  render_document_json?: (requestJson: string) => string
  /** `.canvasforge` 打包/解包：同样是模块级自由函数。 */
  pack_project?: (request: string) => Uint8Array
  unpack_project?: (bytes: Uint8Array) => string
}

export type RustWasmModuleLoader = () => Promise<RustWasmModule>

type JsonObject = Record<string, unknown>

/**
 * Adapts the generated wasm-bindgen module to the stable canvasforge bridge contract.
 * The generated module is injected instead of statically imported so the experiment remains
 * buildable when the Rust artifact has not been generated yet. A host may provide an explicit
 * binary URL because Vite dev servers do not always infer the sibling WASM asset of a dynamic import.
 */
export function createRustWasmLoader(
  loadModule: RustWasmModuleLoader,
  wasmUrl?: string | URL,
): RustWasmFacadeLoader {
  return async () => {
    const module = await loadModule()
    if (module.default) await module.default(wasmUrl)
    const instance = new module.WasmFacade()
    // 把模块级 free function 并入实例（见 `RustWasmModule` 的注释）。
    if (module.local_warp) instance.local_warp = module.local_warp
    if (module.local_warp_rgba) instance.local_warp_rgba = module.local_warp_rgba
    if (module.local_warp_capabilities) instance.local_warp_capabilities = module.local_warp_capabilities
    if (module.texture_compose) instance.texture_compose = module.texture_compose
    if (module.texture_compose_rgba) instance.texture_compose_rgba = module.texture_compose_rgba
    if (module.texture_capabilities) instance.texture_capabilities = module.texture_capabilities
    // `.canvasforge` 打包/解包同样是模块级自由函数，不并入实例就调不到。
    if (module.decode_png16_json) instance.decode_png16_json = module.decode_png16_json
    if (module.export_gif_document_json) instance.export_gif_document_json = module.export_gif_document_json
    if (module.render_document_json) instance.render_document_json = module.render_document_json
    if (module.pack_project) instance.pack_project = module.pack_project
    if (module.unpack_project) instance.unpack_project = module.unpack_project
    return new RustWasmFacadeImpl(instance)
  }
}

class RustWasmFacadeImpl implements RustWasmFacade {
  readonly version: string
  get supportsPngExport(): boolean { return this.instance.export_image !== undefined }
  private disposed = false

  constructor(private readonly instance: RustWasmInstance) {
    const response = parseResponse(instance.init())
    this.version = typeof response.version === 'string' ? response.version : 'canvasforge.rust.wasm.processor.v1'
  }

  async init(): Promise<void> {
    this.assertActive()
  }

  /** E6.2b：16 位解码；ABI 不存在时抛 UNSUPPORTED_OPERATION，由调用方降级。 */
  decodePng16Json(bytes: Uint8Array): string {
    this.assertActive()
    if (!this.instance.decode_png16_json) {
      throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM 16-bit PNG decode ABI is not available in this module.')
    }
    return this.instance.decode_png16_json(bytes)
  }

  /** M11：文档渲染；ABI 不存在时抛 UNSUPPORTED_OPERATION。 */
  renderDocumentJson(requestJson: string): string {
    this.assertActive()
    if (!this.instance.render_document_json) {
      throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM render ABI is not available in this module.')
    }
    return this.instance.render_document_json(requestJson)
  }

  /** M8：多帧 GIF 编码；ABI 不存在时抛 UNSUPPORTED_OPERATION。 */
  exportGifJson(requestJson: string): string {
    this.assertActive()
    if (!this.instance.export_gif_document_json) {
      throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM GIF export ABI is not available in this module.')
    }
    return this.instance.export_gif_document_json(requestJson)
  }

  async inspectPng(bytes: Uint8Array): Promise<{ width: number; height: number }> {
    this.assertActive()
    if (!this.instance.inspect_png) {
      throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust PNG decoding is unavailable in this WASM module.')
    }
    let result: unknown
    try {
      result = JSON.parse(this.instance.inspect_png(bytes))
    } catch (error) {
      throw new RustWasmBridgeError('WASM_ERROR', 'Rust PNG decoder rejected the image.', error)
    }
    if (!result || typeof result !== 'object') {
      throw new RustWasmBridgeError('WASM_ERROR', 'Rust PNG decoder returned invalid image dimensions.')
    }
    const { width, height } = result as { width?: unknown; height?: unknown }
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || Number(width) < 1 || Number(height) < 1) {
      throw new RustWasmBridgeError('WASM_ERROR', 'Rust PNG decoder returned invalid image dimensions.')
    }
    return { width: Number(width), height: Number(height) }
  }

  async openDocument(document: string | Uint8Array): Promise<void> {
    this.assertActive()
    if (document instanceof Uint8Array && this.instance.import_document) {
      const response = parseResponse(this.instance.import_document('imported-image', document))
      if (response.kind !== 'documentImported') {
        throw new RustWasmBridgeError('WASM_ERROR', 'Rust/WASM processor did not import the document.')
      }
      return
    }
    const value = parseDocument(document)
    const width = readPositiveInteger(value.width, 'width')
    const height = readPositiveInteger(value.height, 'height')
    const background = value.background
    const response = this.request({
      op: 'createDocument',
      document: { name: typeof value.name === 'string' ? value.name : undefined, width, height, background },
    })
    if (response.kind !== 'documentCreated') {
      throw new RustWasmBridgeError('WASM_ERROR', 'Rust/WASM processor did not create the document.')
    }
  }

  async execute(command: string, params?: unknown): Promise<unknown> {
    this.assertActive()
    return this.request({ op: 'execute', command, params }).result
  }

  async placeImage(name: string, bytes: Uint8Array, params?: unknown): Promise<unknown> {
    this.assertActive()
    if (!this.instance.place_image) {
      throw new RustWasmBridgeError(
        'UNSUPPORTED_OPERATION',
        'Rust/WASM processor facade image placement is not available in this WASM module.',
      )
    }
    const response = parseResponse(this.instance.place_image(name, bytes, JSON.stringify(params ?? {})))
    if (response.kind !== 'commandResult') {
      throw new RustWasmBridgeError('WASM_ERROR', 'Rust/WASM processor did not place the image.')
    }
    return response.result
  }

  async render(options?: unknown): Promise<Uint8Array> {
    this.assertActive()
    const value = (options ?? {}) as JsonObject
    const width = readPositiveInteger(value.width, 'width')
    const height = readPositiveInteger(value.height, 'height')
    const response = this.request({
      op: 'render',
      render: {
        x: typeof value.x === 'number' ? value.x : 0,
        y: typeof value.y === 'number' ? value.y : 0,
        width,
        height,
      },
    })
    const render = response.render as JsonObject | undefined
    if (!render || !Array.isArray(render.rgba8)) {
      throw new RustWasmBridgeError('WASM_ERROR', 'Rust/WASM processor returned an invalid RGBA response.')
    }
    return Uint8Array.from(render.rgba8.filter((byte): byte is number => typeof byte === 'number'))
  }

  async export(options?: unknown): Promise<Uint8Array> {
    this.assertActive()
    if (this.instance.export_document) {
      const value = (options ?? {}) as JsonObject
      const name = typeof value.name === 'string' ? value.name : 'image.png'
      return this.instance.export_document(name)
    }
    throw new RustWasmBridgeError(
      'UNSUPPORTED_OPERATION',
      'Rust/WASM processor facade export is not available in this WASM module.',
    )
  }

  async exportSource(source: Uint8Array, options?: unknown): Promise<Uint8Array> {
    this.assertActive()
    const value = (options ?? {}) as JsonObject
    const format = typeof value.format === 'string' ? value.format : 'image/png'
    const quality = typeof value.quality === 'number' ? value.quality : undefined

    // 支持转码时用带格式的入口；老产物只有 `export_image`（仅 PNG），
    // 保持向后兼容：请求 PNG 仍走它，其它格式才要求新 ABI。
    if (this.instance.export_image_as) {
      return this.instance.export_image_as('export.png', source, format, quality)
    }
    if (!this.instance.export_image) {
      throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM source-bound export is unavailable in this module.')
    }
    if (format !== 'image/png') {
      throw new RustWasmBridgeError(
        'UNSUPPORTED_OPERATION',
        `Rust/WASM codec does not support ${format} in this build.`,
      )
    }
    return this.instance.export_image('export.png', source)
  }

  async packProject(requestJson: string): Promise<Uint8Array> {
    this.assertActive()
    if (!this.instance.pack_project) {
      throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM project pack ABI is unavailable in this module.')
    }
    return this.instance.pack_project(requestJson)
  }

  async unpackProject(bytes: Uint8Array): Promise<string> {
    this.assertActive()
    if (!this.instance.unpack_project) {
      throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM project unpack ABI is unavailable in this module.')
    }
    return this.instance.unpack_project(bytes)
  }

  async process(operation: ProcessorOperation, source: Uint8Array, mask?: Uint8Array, originalSource?: Uint8Array): Promise<{
    bytes: Uint8Array
    width: number
    height: number
    mimeType: string
    metadata?: Readonly<Record<string, unknown>>
  }> {
    this.assertActive()
    if (!this.instance.process_image) {
      throw new RustWasmBridgeError(
        'UNSUPPORTED_OPERATION',
        'Rust/WASM processor facade image processing is not available in this WASM module.',
      )
    }
    if (operation.kind === 'local-warp') {
      // WARP-02/03：局部网格变形固定走 Rust 权威路径（Canvas 预览只是低延迟近似）。
      if (!this.instance.local_warp) {
        throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM local-warp ABI is not available in this WASM module.')
      }
      const { source, mask, grid, boundaryMode } = operation.input
      const request: JsonObject = {
        sourceBase64: encodeBase64Bytes(new Uint8Array(await source.blob.arrayBuffer())),
        grid,
        boundaryMode: boundaryMode ?? 'clamp',
      }
      if (mask) request.maskBase64 = encodeBase64Bytes(new Uint8Array(await mask.blob.arrayBuffer()))
      let parsed: {
        ok?: boolean
        bytesBase64?: string
        width?: number
        height?: number
        algorithmVersion?: number
        error?: { code?: string; message?: string }
      }
      try {
        parsed = JSON.parse(this.instance.local_warp(JSON.stringify(request))) as typeof parsed
      } catch {
        throw new RustWasmBridgeError('WASM_ERROR', 'Rust/WASM local-warp returned invalid JSON.')
      }
      if (parsed.ok !== true || typeof parsed.bytesBase64 !== 'string') {
        // 把 Rust 的结构化错误码原样带出去，供 UI 分类提示（不静默回落成成功）。
        const code = parsed.error?.code ?? 'WARP_FAILED'
        const detail = parsed.error?.message ?? 'Rust/WASM local-warp failed.'
        throw new RustWasmBridgeError('WASM_ERROR', `[${code}] ${detail}`)
      }
      return {
        bytes: decodeBase64Bytes(parsed.bytesBase64),
        width: parsed.width ?? source.width,
        height: parsed.height ?? source.height,
        mimeType: 'image/png',
        metadata: { algorithmVersion: parsed.algorithmVersion ?? 1, operation: 'local-warp' },
      }
    }
    if (operation.kind === 'texture-composite') {
      // TEX-01：对象贴图合成固定走 Rust 权威路径。
      if (!this.instance.texture_compose) {
        throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM texture-composite ABI is not available in this WASM module.')
      }
      const { source, texture, textureSize, geometry, mask, opacity, blendMode } = operation.input
      const request = {
        textureWidth: textureSize.width,
        textureHeight: textureSize.height,
        geometry,
        opacity,
        blendMode,
      }
      const payload: JsonObject = {
        subjectBase64: encodeBase64Bytes(new Uint8Array(await source.blob.arrayBuffer())),
        textureBase64: encodeBase64Bytes(new Uint8Array(await texture.blob.arrayBuffer())),
        request,
      }
      if (mask) payload.maskBase64 = encodeBase64Bytes(new Uint8Array(await mask.blob.arrayBuffer()))
      let parsed: { ok?: boolean; bytesBase64?: string; algorithmVersion?: number; error?: { code?: string; message?: string } }
      try {
        parsed = JSON.parse(this.instance.texture_compose(JSON.stringify(payload))) as typeof parsed
      } catch {
        throw new RustWasmBridgeError('WASM_ERROR', 'Rust/WASM texture-compose returned invalid JSON.')
      }
      if (parsed.ok !== true || typeof parsed.bytesBase64 !== 'string') {
        const code = parsed.error?.code ?? 'WARP_FAILED'
        const detail = parsed.error?.message ?? 'Rust/WASM texture-compose failed.'
        throw new RustWasmBridgeError('WASM_ERROR', `[${code}] ${detail}`)
      }
      return {
        bytes: decodeBase64Bytes(parsed.bytesBase64),
        width: source.width,
        height: source.height,
        mimeType: 'image/png',
        metadata: { algorithmVersion: parsed.algorithmVersion ?? 1, operation: 'texture-composite' },
      }
    }
    if (operation.kind === 'apng-encode-begin' || operation.kind === 'apng-encode-add-frame' || operation.kind === 'apng-encode-finish' || operation.kind === 'apng-encode-cancel') {
      const method = operation.kind === 'apng-encode-begin' ? this.instance.apng_encode_begin
        : operation.kind === 'apng-encode-add-frame' ? this.instance.apng_encode_add_frame
          : operation.kind === 'apng-encode-finish' ? this.instance.apng_encode_finish
            : this.instance.apng_encode_cancel
      if (!method) throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM APNG streaming ABI is not available in this WASM module.')
      return {
        bytes: new TextEncoder().encode(method.call(this.instance, JSON.stringify(operation.input))),
        width: 0,
        height: 0,
        mimeType: 'application/json',
      }
    }
    if (operation.kind === 'apng-encode') {
      if (!this.instance.apng_encode) {
        throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM apng-encode ABI is not available in this WASM module.')
      }
      const json = this.instance.apng_encode(JSON.stringify(operation.input))
      let parsed: { ok?: boolean; bytesBase64?: string; frameCount?: number; canvas?: { width: number; height: number }; loopCount?: number; totalDurationMs?: number; error?: { code?: string; message?: string } }
      try { parsed = JSON.parse(json) as typeof parsed } catch { throw new RustWasmBridgeError('WASM_ERROR', 'Rust/WASM apng-encode returned invalid JSON.') }
      if (parsed.ok !== true || typeof parsed.bytesBase64 !== 'string') {
        return { bytes: new TextEncoder().encode(json), width: operation.input.canvas.width, height: operation.input.canvas.height, mimeType: 'application/json' }
      }
      return {
        bytes: decodeBase64Bytes(parsed.bytesBase64),
        width: parsed.canvas?.width ?? operation.input.canvas.width,
        height: parsed.canvas?.height ?? operation.input.canvas.height,
        mimeType: 'image/png',
        metadata: { frameCount: parsed.frameCount, canvas: parsed.canvas, loopCount: parsed.loopCount, totalDurationMs: parsed.totalDurationMs },
      }
    }
    if (operation.kind === 'apng-export') {
      if (!this.instance.apng_export) {
        throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM apng-export ABI is not available in this WASM module.')
      }
      const json = this.instance.apng_export(source, JSON.stringify({ loopCount: operation.input.loopCount }))
      let parsed: {
        ok?: boolean; changed?: boolean; bytesBase64?: string; frameCount?: number; canvas?: { width: number; height: number }
        loopCount?: number; totalDurationMs?: number; error?: { code?: string; message?: string }
      }
      try { parsed = JSON.parse(json) as typeof parsed } catch { throw new RustWasmBridgeError('WASM_ERROR', 'Rust/WASM apng-export returned invalid JSON.') }
      if (parsed.ok !== true || typeof parsed.bytesBase64 !== 'string') {
        return {
          bytes: new TextEncoder().encode(json),
          width: operation.input.source.width,
          height: operation.input.source.height,
          mimeType: 'application/json',
        }
      }
      return {
        bytes: decodeBase64Bytes(parsed.bytesBase64),
        width: parsed.canvas?.width ?? operation.input.source.width,
        height: parsed.canvas?.height ?? operation.input.source.height,
        mimeType: 'image/png',
        metadata: {
          changed: parsed.changed === true,
          frameCount: parsed.frameCount,
          canvas: parsed.canvas,
          loopCount: parsed.loopCount,
          totalDurationMs: parsed.totalDurationMs,
        },
      }
    }
    if (operation.kind === 'apng-align') {
      if (!this.instance.apng_align) {
        throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM apng-align ABI is not available in this WASM module.')
      }
      const json = this.instance.apng_align(source, JSON.stringify(operation.input.options))
      let parsed: {
        ok?: boolean; changed?: boolean; bytesBase64?: string; fromCanvas?: { width: number; height: number }; toCanvas?: { width: number; height: number }
        referenceFrame?: number; anchor?: string; mode?: string; referenceAnchor?: { x: number; y: number }; suggestedTarget?: { x: number; y: number }
        globalDelta?: { x: number; y: number }; frameCount?: number; totalDurationMs?: number; loopCount?: number; frames?: readonly unknown[]; error?: { code?: string; message?: string }
      }
      try { parsed = JSON.parse(json) as typeof parsed } catch { throw new RustWasmBridgeError('WASM_ERROR', 'Rust/WASM apng-align returned invalid JSON.') }
      if (parsed.ok !== true || typeof parsed.bytesBase64 !== 'string') {
        return {
          bytes: new TextEncoder().encode(json),
          width: operation.input.source.width,
          height: operation.input.source.height,
          mimeType: 'application/json',
        }
      }
      return {
        bytes: decodeBase64Bytes(parsed.bytesBase64),
        width: parsed.toCanvas?.width ?? operation.input.source.width,
        height: parsed.toCanvas?.height ?? operation.input.source.height,
        mimeType: 'image/png',
        metadata: {
          changed: parsed.changed === true,
          fromCanvas: parsed.fromCanvas,
          toCanvas: parsed.toCanvas,
          referenceFrame: parsed.referenceFrame,
          anchor: parsed.anchor,
          mode: parsed.mode,
          referenceAnchor: parsed.referenceAnchor,
          suggestedTarget: parsed.suggestedTarget,
          globalDelta: parsed.globalDelta,
          frameCount: parsed.frameCount,
          totalDurationMs: parsed.totalDurationMs,
          loopCount: parsed.loopCount,
          frames: parsed.frames,
        },
      }
    }
    if (operation.kind === 'apng-trim') {
      if (!this.instance.apng_trim) {
        throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM apng-trim ABI is not available in this WASM module.')
      }
      const json = this.instance.apng_trim(source, JSON.stringify(operation.input.options))
      let parsed: {
        ok?: boolean; changed?: boolean; bytesBase64?: string; fromCanvas?: { width: number; height: number }; toCanvas?: { width: number; height: number }
        frameCount?: number; totalDurationMs?: number; loopCount?: number; frames?: readonly unknown[]; error?: { code?: string; message?: string }
      }
      try { parsed = JSON.parse(json) as typeof parsed } catch { throw new RustWasmBridgeError('WASM_ERROR', 'Rust/WASM apng-trim returned invalid JSON.') }
      if (parsed.ok !== true || typeof parsed.bytesBase64 !== 'string') {
        return {
          bytes: new TextEncoder().encode(json),
          width: operation.input.source.width,
          height: operation.input.source.height,
          mimeType: 'application/json',
        }
      }
      return {
        bytes: decodeBase64Bytes(parsed.bytesBase64),
        width: parsed.toCanvas?.width ?? operation.input.source.width,
        height: parsed.toCanvas?.height ?? operation.input.source.height,
        mimeType: 'image/png',
        metadata: {
          changed: parsed.changed === true,
          fromCanvas: parsed.fromCanvas,
          toCanvas: parsed.toCanvas,
          frameCount: parsed.frameCount,
          totalDurationMs: parsed.totalDurationMs,
          loopCount: parsed.loopCount,
          frames: parsed.frames ?? [],
        },
      }
    }
    if (operation.kind === 'apng-frames') {
      if (!this.instance.apng_frames) {
        throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM apng-frames ABI is not available in this WASM module.')
      }
      const json = this.instance.apng_frames(source)
      return {
        bytes: new TextEncoder().encode(json),
        width: operation.input.source.width,
        height: operation.input.source.height,
        mimeType: 'application/json',
      }
    }
    if (operation.kind === 'apng-info') {
      if (!this.instance.apng_info) {
        throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM apng-info ABI is not available in this WASM module.')
      }
      const json = this.instance.apng_info(source)
      return {
        bytes: new TextEncoder().encode(json),
        width: operation.input.source.width,
        height: operation.input.source.height,
        mimeType: 'application/json',
      }
    }
    if (operation.kind === 'png-metadata-write') {
      if (!this.instance.png_set_metadata) {
        throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM png-metadata-write ABI is not available in this WASM module.')
      }
      const json = this.instance.png_set_metadata(source, JSON.stringify(operation.input.edits))
      let parsed: {
        ok?: boolean
        changed?: boolean
        bytesBase64?: string
        error?: { code?: string; message?: string }
      }
      try {
        parsed = JSON.parse(json) as typeof parsed
      } catch {
        throw new RustWasmBridgeError('WASM_ERROR', 'Rust/WASM png-metadata-write returned invalid JSON.')
      }
      if (parsed.ok !== true || typeof parsed.bytesBase64 !== 'string') {
        // 结构化错误以 JSON bytes 返回，由 ImageProcessor.updatePngMetadata 解析。
        return {
          bytes: new TextEncoder().encode(json),
          width: operation.input.source.width,
          height: operation.input.source.height,
          mimeType: 'application/json',
        }
      }
      return {
        bytes: decodeBase64Bytes(parsed.bytesBase64),
        width: operation.input.source.width,
        height: operation.input.source.height,
        mimeType: 'image/png',
        metadata: { changed: parsed.changed === true },
      }
    }
    if (operation.kind === 'image-metadata') {
      if (!this.instance.image_metadata) {
        throw new RustWasmBridgeError('UNSUPPORTED_OPERATION', 'Rust/WASM image-metadata ABI is not available in this WASM module.')
      }
      const json = this.instance.image_metadata(source)
      return {
        bytes: new TextEncoder().encode(json),
        width: operation.input.source.width,
        height: operation.input.source.height,
        mimeType: 'application/json',
      }
    }
    if (operation.kind === 'png-metadata') {
      if (!this.instance.png_metadata) {
        throw new RustWasmBridgeError(
          'UNSUPPORTED_OPERATION',
          'Rust/WASM png-metadata ABI is not available in this WASM module.',
        )
      }
      const json = this.instance.png_metadata(source)
      return {
        bytes: new TextEncoder().encode(json),
        width: operation.input.source.width,
        height: operation.input.source.height,
        mimeType: 'application/json',
      }
    }
    if (operation.kind === 'png-trim') {
      if (!this.instance.trim_png_bounds) {
        throw new RustWasmBridgeError(
          'UNSUPPORTED_OPERATION',
          'Rust/WASM png-trim ABI is not available in this WASM module.',
        )
      }
      const json = this.instance.trim_png_bounds(
        source,
        operation.input.threshold ?? 1,
        operation.input.padding ?? 0,
      )
      let parsed: {
        ok?: boolean
        empty?: boolean
        bounds?: { x: number; y: number; width: number; height: number }
        original?: { width: number; height: number }
        bytesBase64?: string
        code?: string
        message?: string
      }
      try {
        parsed = JSON.parse(json) as typeof parsed
      } catch {
        throw new RustWasmBridgeError('WASM_ERROR', 'Rust/WASM png-trim returned invalid JSON.')
      }
      if (!parsed.ok || !parsed.bounds || !parsed.original || typeof parsed.bytesBase64 !== 'string') {
        throw new RustWasmBridgeError('WASM_ERROR', parsed.message ?? 'Rust/WASM png-trim failed.')
      }
      return {
        bytes: decodeBase64Bytes(parsed.bytesBase64),
        width: parsed.bounds.width,
        height: parsed.bounds.height,
        mimeType: 'image/png',
        metadata: { bounds: parsed.bounds, original: parsed.original, empty: parsed.empty === true },
      }
    }
    if (operation.kind === 'mask-blur' || operation.kind === 'mask-sharpen') {
      if (operation.kind === 'mask-blur' ? !this.instance.blur_mask : !this.instance.sharpen_mask) {
        throw new RustWasmBridgeError(
          'UNSUPPORTED_OPERATION',
          `Rust/WASM processor ${operation.kind} ABI is not available in this WASM module.`,
        )
      }
      const bytes = operation.kind === 'mask-blur'
        ? this.instance.blur_mask!(source, operation.input.radiusPx)
        : this.instance.sharpen_mask!(source, operation.input.amount, operation.input.radiusPx)
      return {
        bytes,
        width: operation.input.source.width,
        height: operation.input.source.height,
        mimeType: 'image/png',
      }
    }
    if (operation.kind === 'mask') {
      if (!this.instance.process_mask) {
        throw new RustWasmBridgeError(
          'UNSUPPORTED_OPERATION',
          'Rust/WASM processor facade mask processing is not available in this WASM module.',
        )
      }
      if (!mask) {
        throw new RustWasmBridgeError('INVALID_DOCUMENT', 'A raster mask is required for mask processing.')
      }
      return {
        bytes: this.instance.process_mask(
          'processed.png',
          source,
          mask,
          JSON.stringify({
            kind: operation.kind,
            mode: operation.input.mode,
            inverted: operation.input.inverted,
          }),
        ),
        width: operation.input.source.width,
        height: operation.input.source.height,
        mimeType: 'image/png',
      }
    }
    if (operation.kind === 'decontaminate-color') {
      if (!this.instance.process_decontaminate) {
        throw new RustWasmBridgeError(
          'UNSUPPORTED_OPERATION',
          'Rust/WASM processor decontaminate color ABI is not available in this WASM module.',
        )
      }
      if (!mask) {
        throw new RustWasmBridgeError('INVALID_DOCUMENT', 'A raster mask is required for decontaminate color.')
      }
      return {
        bytes: this.instance.process_decontaminate(
          'processed.png',
          source,
          mask,
          JSON.stringify({
            kind: operation.kind,
            backgroundColor: operation.input.backgroundColor,
            strength: operation.input.strength,
          }),
        ),
        width: operation.input.source.width,
        height: operation.input.source.height,
        mimeType: 'image/png',
      }
    }
    if (operation.kind === 'guided-matting') {
      if (!this.instance.process_guided_matting) {
        throw new RustWasmBridgeError(
          'UNSUPPORTED_OPERATION',
          'Rust/WASM guided matting ABI is not available in this WASM module.',
        )
      }
      if (!mask) {
        throw new RustWasmBridgeError('INVALID_DOCUMENT', 'A raster mask is required to build a trimap.')
      }
      return {
        bytes: this.instance.process_guided_matting(
          'trimap.png',
          source,
          mask,
          JSON.stringify({
            kind: operation.kind,
            roi: operation.input.roi,
            prompts: operation.input.prompts,
            mode: operation.input.mode ?? 'trimap',
            unknownBandRadius: operation.input.unknownBandRadius,
          }),
        ),
        width: operation.input.source.width,
        height: operation.input.source.height,
        mimeType: 'image/png',
      }
    }
    if (operation.kind === 'mask-combine') {
      if (!this.instance.process_mask) {
        throw new RustWasmBridgeError(
          'UNSUPPORTED_OPERATION',
          'Rust/WASM processor facade mask processing is not available in this WASM module.',
        )
      }
      if (!mask) {
        throw new RustWasmBridgeError('INVALID_DOCUMENT', 'Combining masks requires a second raster mask.')
      }
      return {
        bytes: this.instance.process_mask(
          'processed.png',
          source,
          mask,
          JSON.stringify({ kind: operation.kind, operation: operation.input.operation }),
        ),
        width: operation.input.base.width,
        height: operation.input.base.height,
        mimeType: 'image/png',
      }
    }
    if (operation.kind === 'selection-combine') {
      if (!this.instance.process_mask) {
        throw new RustWasmBridgeError(
          'UNSUPPORTED_OPERATION',
          'Rust/WASM processor facade mask processing is not available in this WASM module.',
        )
      }
      if (!mask) {
        throw new RustWasmBridgeError('INVALID_DOCUMENT', 'Combining selections requires a second coverage raster.')
      }
      return {
        bytes: this.instance.process_mask(
          'selection.png',
          source,
          mask,
          JSON.stringify({ kind: operation.kind, operation: operation.input.operation }),
        ),
        width: operation.input.base.width,
        height: operation.input.base.height,
        mimeType: 'image/png',
      }
    }
    if (operation.kind === 'selection-refine') {
      return {
        bytes: this.instance.process_image(
          'selection.png',
          source,
          JSON.stringify({
            kind: operation.kind,
            expandPx: operation.input.expandPx,
            featherPx: operation.input.featherPx,
          }),
        ),
        width: operation.input.source.width,
        height: operation.input.source.height,
        mimeType: 'image/png',
      }
    }
    if (operation.kind !== 'rasterize' && operation.kind !== 'filter' && operation.kind !== 'channel' && operation.kind !== 'brush' && operation.kind !== 'mask-refine' && operation.kind !== 'solid-key') {
      throw new RustWasmBridgeError(
        'UNSUPPORTED_OPERATION',
        `Rust/WASM processor facade does not support ${operation.kind} yet.`,
      )
    }
    if (operation.kind === 'brush' && operation.input.mode === 'restore' && originalSource) {
      if (!this.instance.process_brush) {
        throw new RustWasmBridgeError(
          'UNSUPPORTED_OPERATION',
          'Rust/WASM processor restore brush ABI is unavailable in this module.',
        )
      }
      return {
        bytes: this.instance.process_brush(
          'processed.png',
          source,
          originalSource,
          JSON.stringify({ kind: 'brush', mode: operation.input.mode, strokes: operation.input.strokes }),
        ),
        width: operation.input.source.width,
        height: operation.input.source.height,
        mimeType: 'image/png',
      }
    }
    return {
      bytes: this.instance.process_image('processed.png', source, JSON.stringify(
        operation.kind === 'filter'
          ? { kind: operation.kind, filter: operation.input.filter, parameters: operation.input.parameters }
          : operation.kind === 'channel'
            ? operation.input.channels
              ? { kind: operation.kind, channel: operation.input.channel, channels: operation.input.channels }
              : { kind: operation.kind, channel: operation.input.channel }
            : operation.kind === 'mask-refine'
          ? { kind: operation.kind, refinement: operation.input.refinement }
            : operation.kind === 'solid-key'
              ? {
                kind: operation.kind,
                backgroundColor: operation.input.backgroundColor,
                threshold: operation.input.threshold,
                softness: operation.input.softness,
              }
            : operation.kind === 'brush'
              ? { kind: operation.kind, mode: operation.input.mode, strokes: operation.input.strokes }
              : { kind: operation.kind },
      )),
      width: operation.input.source.width,
      height: operation.input.source.height,
      mimeType: 'image/png',
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.instance.dispose()
    this.disposed = true
  }

  private request(request: JsonObject): JsonObject {
    try {
      return parseResponse(this.instance.request(JSON.stringify(request)))
    } catch (error) {
      if (error instanceof RustWasmBridgeError) throw error
      throw normalizeRustError(error)
    }
  }

  private assertActive(): void {
    if (this.disposed) throw new RustWasmBridgeError('DISPOSED', 'Rust/WASM Image Processor facade has been disposed.')
  }
}

function parseDocument(document: string | Uint8Array): JsonObject {
  try {
    const source = document instanceof Uint8Array ? new TextDecoder().decode(document) : document
    const value: unknown = JSON.parse(source)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Document must be an object.')
    return value as JsonObject
  } catch (error) {
    throw new RustWasmBridgeError('INVALID_DOCUMENT', 'Document input must be valid JSON.', error)
  }
}

function readPositiveInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new RustWasmBridgeError('INVALID_DOCUMENT', `${field} must be a positive integer.`)
  }
  return value
}

function parseResponse(source: string): JsonObject {
  try {
    const value: unknown = JSON.parse(source)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Response must be an object.')
    return value as JsonObject
  } catch (error) {
    throw new RustWasmBridgeError('WASM_ERROR', 'Rust/WASM processor returned invalid JSON.', error)
  }
}

function normalizeRustError(error: unknown): RustWasmBridgeError {
  if (typeof error === 'string') {
    try {
      const value = JSON.parse(error) as { code?: string; message?: string }
      if (value.code && value.message) {
        return new RustWasmBridgeError(value.code as never, value.message, error)
      }
    } catch {
      // Keep the original string as the fallback error message.
    }
    return new RustWasmBridgeError('WASM_ERROR', error, error)
  }
  return new RustWasmBridgeError('WASM_ERROR', 'Rust/WASM Image Processor request failed.', error)
}

function decodeBase64Bytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/**
 * 逐块编码 base64，避免 `String.fromCharCode(...bytes)` 在大图上爆调用栈
 * （局部变形动辄处理数 MP 的图层，展开式写法会直接 RangeError）。
 */
function encodeBase64Bytes(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}
