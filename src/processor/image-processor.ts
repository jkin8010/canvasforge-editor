import type { ProcessorFailureInjector } from './processor-failure-injection.js'
import type { PngMetadataInput, PngMetadataResult } from './png-metadata-types.js'
import type { ImageMetadataInput, ImageMetadataResult } from './image-metadata-types.js'
import type { PngMetadataWriteInput, PngMetadataWriteResult } from './png-metadata-write-types.js'
import type { ApngInfoInput, ApngInfoResult } from './apng-types.js'
import type { ApngFramesInput, ApngFramesResult } from './apng-frame-types.js'
import type { ApngTrimInput, ApngTrimResult, ApngTrimCanvas as ApngTrimCanvasLike, ApngTrimFrameInfo } from './apng-trim-types.js'
import type { LocalWarpInput } from './local-warp-types.js'
import type { TextureCompositeInput } from './texture-types.js'
import type { ApngAlignInput, ApngAlignResult, ApngAlignCanvas as ApngAlignCanvasLike, ApngAlignFrameInfo, ApngAlignPoint, ApngAlignMode } from './apng-align-types.js'
import type { ApngExportInput, ApngExportResult } from './apng-export-types.js'
import type { ApngEncodeInput, ApngEncodeResult } from './apng-encode-types.js'
import type {
  ApngEncodeAddFrameInput, ApngEncodeAddResult, ApngEncodeBeginInput, ApngEncodeBeginResult,
  ApngEncodeCancelResult, ApngEncodeFinishResult, ApngEncodeSessionInput,
} from './apng-stream-types.js'
import { normalizeMaskFilterAmount, normalizeMaskFilterRadius } from './mask-filter-parameters.js'
import { rasterBytes } from './raster-input.js'
import {
  parsePng16Json, type Png16DecodeInput, type Png16DecodeResult,
  type Png16DownconvertOptions, type Png16Rgba8Result,
} from './png16.js'
import { downconvertPng16 } from '../core/color/downconvert.js'
import type { GifExportInput, GifExportResult } from './gif-types.js'
import type { BuildRenderRequestResult, RenderRequestSpec } from '../core/render/render-request.js'
import type {
  AssetResult,
  BrushInput,
  ChannelInput,
  CutoutInput,
  DecontaminateColorInput,
  GuidedMattingInput,
  ExportInput,
  FilterInput,
  LiquifyInput,
  MaskBlurInput,
  MaskCombineInput,
  MaskInput,
  MaskRefinementInput,
  MaskSharpenInput,
  TrimPngInput,
  RustWasmProcessorBackend,
  ProcessorCapability,
  ProcessorOperation,
  RasterizeInput,
  SelectionMaskInput,
  SelectionCombineInput,
  SelectionRefineInput,
  SolidKeyInput,
} from './types.js'

export class ImageProcessorError extends Error {
  readonly code: 'NOT_INITIALIZED' | 'UNSUPPORTED' | 'RUNTIME_ERROR'
  readonly capability?: ProcessorCapability

  constructor(
    code: ImageProcessorError['code'],
    message: string,
    options?: ErrorOptions & { capability?: ProcessorCapability },
  ) {
    super(message, options)
    this.name = 'ImageProcessorError'
    this.code = code
    this.capability = options?.capability
  }
}

export interface ImageProcessor {
  readonly version: string
  readonly capabilities: ReadonlySet<ProcessorCapability>
  initialize(): Promise<void>
  /**
   * `.canvasforge` 打包：入参是 PackRequest 的 JSON，返回 ZIP 容器字节。
   *
   * 可选：只有 Rust/WASM 后端实现了它，其它处理器不必提供。
   */
  packProject?(requestJson: string): Promise<Uint8Array>
  /** `.canvasforge` 解包：返回结构化 JSON 文本（成功或失败都由 Rust 决定）。 */
  unpackProject?(bytes: Uint8Array): Promise<string>
  rasterize(input: RasterizeInput): Promise<AssetResult>
  applyFilter(input: FilterInput): Promise<AssetResult>
  previewChannel(input: ChannelInput): Promise<AssetResult>
  applyMask(input: MaskInput): Promise<AssetResult>
  combineMasks(input: MaskCombineInput): Promise<AssetResult>
  refineMask(input: MaskRefinementInput): Promise<AssetResult>
  /**
   * CUT-07-MASKFILTER-01（additive、可选）：掩版模糊。fake processor 可不实现；
   * 调用方使用可选链 `processor.blurMask?.(...)`。
   */
  blurMask?(input: MaskBlurInput): Promise<AssetResult>
  /** CUT-07-MASKFILTER-01（additive、可选）：掩版锐化（unsharp mask）。 */
  sharpenMask?(input: MaskSharpenInput): Promise<AssetResult>
  /**
   * WARP-02/03（additive、可选）：局部网格变形的高质量重采样。
   *
   * 与 `blurMask?` 同构：后端未实现时为 `undefined`，调用方必须先判断再调用，
   * 不要用 `try/catch` 猜能力。Canvas 预览不走这里（那是低延迟近似），
   * 只有"确认应用"才要求走这条 Rust 权威路径。
   */
  localWarp?(input: LocalWarpInput): Promise<AssetResult>
  /**
   * TEX-01（additive、可选）：对象贴图合成。
   *
   * 与 `localWarp?` 同构：后端未实现时为 `undefined`，调用方必须先判断。
   */
  textureComposite?(input: TextureCompositeInput): Promise<AssetResult>
  /**
   * E5-PNGTRIM-01（additive、可选）：按 Alpha 透明边界裁切 PNG。
   * metadata 携带 Rust 计算的 bounds/original/empty，供 UI 做坐标映射。
   */
  trimPng?(input: TrimPngInput): Promise<AssetResult>
  /**
   * E6.2b（additive、可选）：解码 16 位 PNG，返回结构化结果（不抛异常）。
   * 后端未提供该能力时返回 `UNSUPPORTED_BACKEND`，调用方据此降级。
   */
  decodePng16?(input: Png16DecodeInput): Promise<Png16DecodeResult>
  /**
   * M8（additive、可选）：多帧导出 GIF。
   * **有损**：最多 256 色、1 位透明、延迟取整到 10ms；APNG 能用的场景应优先 APNG。
   */
  exportGif?(input: GifExportInput): Promise<GifExportResult>
  /**
   * M11（additive、可选）：把渲染请求渲成 PNG。
   * 与 MCP 的 `editor_export_png` 走**同一个** wasm 实现，这是跨端逐像素一致的前提。
   */
  renderDocument?(request: RenderRequestSpec): Promise<RenderDocumentResult>
  /**
   * E6.2c（additive、可选）：解码并直接降为 8 位 RGBA，供画布/导出使用。
   * `record` 记录降位深路径（quantize 或 tonemap）与参数，便于追溯有损步骤。
   */
  decodePng16AsRgba8?(
    input: Png16DecodeInput & Png16DownconvertOptions,
  ): Promise<Png16Rgba8Result | Extract<Png16DecodeResult, { ok: false }>>
  /**
   * E5-PNGMETA-01（additive、可选）：只读 PNG chunk/CRC/元信息。
   * 成功/结构化错误都通过 `PngMetadataResult` 返回，不抛异常。
   */
  pngMetadata?(input: PngMetadataInput): Promise<PngMetadataResult>
  /**
   * E5-METADATA-02（additive、可选）：PNG/JPEG + Exif/TIFF 统一元信息。
   * UI 优先新方法；能力缺失时可回退旧 `pngMetadata`。
   */
  imageMetadata?(input: ImageMetadataInput): Promise<ImageMetadataResult>
  /**
   * E5-METADATA-04（additive、可选）：PNG 元数据写回（tEXt/gAMA/pHYs）。
   * 成功返回新 PNG blob；失败返回结构化 code/message（不抛异常）。
   */
  updatePngMetadata?(input: PngMetadataWriteInput): Promise<PngMetadataWriteResult>
  /**
   * E6-APNG-01（additive、可选）：APNG 容器/帧信息（纯容器解析，不解码像素）。
   */
  apngInfo?(input: ApngInfoInput): Promise<ApngInfoResult>
  /**
   * E6-APNG-02（additive、可选）：Rust 解码并合成每帧完整画布 PNG。
   */
  apngFrames?(input: ApngFramesInput): Promise<ApngFramesResult>
  /**
   * E6-APNG-03（additive、可选）：APNG 帧批量 Trim（统一画布 + 锚点）。
   */
  apngTrim?(input: ApngTrimInput): Promise<ApngTrimResult>
  /**
   * APNG-D73-01（additive、可选）：参考帧 + 固定锚点对齐。
   */
  apngAlign?(input: ApngAlignInput): Promise<ApngAlignResult>
  /**
   * E6-APNG-04（additive、可选）：APNG 导出（loop 参数，必要时重编码）。
   */
  apngExport?(input: ApngExportInput): Promise<ApngExportResult>
  /**
   * VIDEO-01（additive、可选）：帧序列 → APNG 编码（MP4 抽帧导入）。
   */
  apngEncode?(input: ApngEncodeInput): Promise<ApngEncodeResult>
  /** VIDEO-05（additive、可选）：流式 APNG 编码会话。 */
  apngEncodeBegin?(input: ApngEncodeBeginInput): Promise<ApngEncodeBeginResult>
  apngEncodeAddFrame?(input: ApngEncodeAddFrameInput): Promise<ApngEncodeAddResult>
  apngEncodeFinish?(input: ApngEncodeSessionInput): Promise<ApngEncodeFinishResult>
  apngEncodeCancel?(input: ApngEncodeSessionInput): Promise<ApngEncodeCancelResult>
  materializeSelectionMask(input: SelectionMaskInput): Promise<AssetResult>
  /** 选区布尔（SEL-WASM-01，additive）：产物为不透明灰度覆盖度 PNG。 */
  combineSelection(input: SelectionCombineInput): Promise<AssetResult>
  /** 选区细化（SEL-WASM-01，additive）：先形态学后羽化。 */
  refineSelection(input: SelectionRefineInput): Promise<AssetResult>
  liquify(input: LiquifyInput): Promise<AssetResult>
  brush(input: BrushInput): Promise<AssetResult>
  removeBackground(input: CutoutInput): Promise<AssetResult>
  solidKey(input: SolidKeyInput): Promise<AssetResult>
  decontaminateColor(input: DecontaminateColorInput): Promise<AssetResult>
  guidedMatting(input: GuidedMattingInput): Promise<AssetResult>
  export(input: ExportInput): Promise<Blob>
  dispose(): Promise<void>
  /**
   * Scope id every job started by this view is tagged with. `undefined` on a
   * root processor; set on views returned by `forScope`.
   */
  readonly jobScopeId?: string
  /**
   * Cancel in-flight work and prevent its result from being delivered or
   * committed. This is a full clear and also invalidates backend-level work.
   *
   * Kept public for `dispose()` and genuine "clear everything" semantics.
   * Editor providers must use `cancelScope` instead: a full clear would abort
   * unrelated sessions' work (see the scope-ified provider cancellation).
   */
  cancelPending?(reason?: string): void
  /**
   * Cancel only the in-flight jobs belonging to one job scope (see `forScope`),
   * leaving unrelated work untouched. Precise at the promise layer only: the
   * backend is not notified, so it may still finish the canceled work — callers
   * must discard the result via their own target/revision validation.
   *
   * Required: every processor must support scope-tagged cancellation, otherwise
   * callers silently fall back to no cancellation at all.
   */
  cancelScope(scopeId: string, reason?: string): void
  /**
   * Returns a view of this processor whose jobs are tagged with `scopeId`, so a
   * sub-session (e.g. the Mask Editor) can cancel everything it started when it
   * closes without disturbing the parent session.
   *
   * Required for the same reason as `cancelScope`.
   */
  forScope(scopeId: string): ImageProcessor
}

interface PendingJob {
  readonly cancel: (error: Error) => void
  readonly scopeId?: string
}

interface ProcessorSharedState {
  initialized: boolean
  nextJobId: number
  readonly pendingJobs: Map<number, PendingJob>
}

function createSharedState(): ProcessorSharedState {
  return { initialized: false, nextJobId: 1, pendingJobs: new Map() }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Adapter boundary for Rust/WASM image processing. Rust objects never cross this class;
 * only versioned pixel assets and Blob exports are returned to the editor.
 */

const GIF_ERROR_CODES: ReadonlySet<string> = new Set<string>([
  'INVALID_REQUEST',
  'DECODE_FAILED',
  'ENCODE_FAILED',
  'SIZE_MISMATCH',
])

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}

export type RenderDocumentResult =
  | { readonly ok: true; readonly png: Uint8Array; readonly width: number; readonly height: number }
  | { readonly ok: false; readonly code: string; readonly message: string }

function parseRenderResult(json: string): RenderDocumentResult {
  let parsed: { ok?: boolean; pngBase64?: string; width?: number; height?: number; code?: string; message?: string }
  try {
    parsed = JSON.parse(json) as typeof parsed
  } catch {
    return { ok: false, code: 'ENCODE_FAILED', message: 'Rust 返回的不是合法 JSON' }
  }
  if (parsed.ok === true && typeof parsed.pngBase64 === 'string') {
    return {
      ok: true,
      png: base64ToBytes(parsed.pngBase64),
      width: parsed.width ?? 0,
      height: parsed.height ?? 0,
    }
  }
  return { ok: false, code: parsed.code ?? 'ENCODE_FAILED', message: parsed.message ?? '渲染失败' }
}

function parseGifResult(json: string): GifExportResult {
  let parsed: { ok?: boolean; gifBase64?: string; frameCount?: number; code?: string; message?: string }
  try {
    parsed = JSON.parse(json) as typeof parsed
  } catch {
    return { ok: false, code: 'ENCODE_FAILED', message: 'Rust 返回的不是合法 JSON' }
  }
  if (parsed.ok === true && typeof parsed.gifBase64 === 'string') {
    return { ok: true, bytes: base64ToBytes(parsed.gifBase64), frameCount: parsed.frameCount ?? 0 }
  }
  const code = parsed.code && GIF_ERROR_CODES.has(parsed.code) ? (parsed.code as GifExportResult extends { ok: false; code: infer C } ? C : never) : 'ENCODE_FAILED'
  return { ok: false, code: code as never, message: parsed.message ?? 'GIF 导出失败' }
}

export class RustWasmImageProcessor implements ImageProcessor {
  private readonly state: ProcessorSharedState
  private readonly scopeId: string | undefined
  /**
   * 失败/延迟注入缝：只可能由调用方通过构造选项显式注入。库不提供默认实现、
   * 不读全局标志、不安装全局句柄——未注入时下面的注入调用点全部短路为 `undefined`，
   * 生产宿主无法从外部把规则装配进来。
   */
  private readonly failureInjection: ProcessorFailureInjector | undefined

  constructor(
    private readonly backend: RustWasmProcessorBackend,
    options: {
      sharedState?: ProcessorSharedState
      scopeId?: string
      failureInjection?: ProcessorFailureInjector
    } = {},
  ) {
    this.state = options.sharedState ?? createSharedState()
    this.scopeId = options.scopeId
    this.failureInjection = options.failureInjection
  }

  get version(): string { return this.backend.version }
  get capabilities(): ReadonlySet<ProcessorCapability> { return this.backend.capabilities }

  /** Job scope this view tags its work with; undefined for the root processor. */
  get jobScopeId(): string | undefined { return this.scopeId }

  forScope(scopeId: string): ImageProcessor {
    return new RustWasmImageProcessor(this.backend, {
      sharedState: this.state,
      scopeId,
      failureInjection: this.failureInjection,
    })
  }

  async initialize(): Promise<void> {
    if (this.state.initialized) return
    try {
      await this.backend.initialize?.()
      this.state.initialized = true
    } catch (error) {
      throw new ImageProcessorError('RUNTIME_ERROR', 'Rust/WASM processor failed to initialize', { cause: error })
    }
  }

  rasterize(input: RasterizeInput): Promise<AssetResult> {
    return this.process({ kind: 'rasterize', input })
  }

  applyFilter(input: FilterInput): Promise<AssetResult> {
    return this.process({ kind: 'filter', input })
  }

  previewChannel(input: ChannelInput): Promise<AssetResult> {
    return this.process({ kind: 'channel', input })
  }

  applyMask(input: MaskInput): Promise<AssetResult> {
    return this.process({ kind: 'mask', input })
  }

  combineMasks(input: MaskCombineInput): Promise<AssetResult> {
    return this.process({ kind: 'mask-combine', input })
  }

  refineMask(input: MaskRefinementInput): Promise<AssetResult> {
    return this.process({ kind: 'mask-refine', input })
  }

  blurMask(input: MaskBlurInput): Promise<AssetResult> {
    return this.process({
      kind: 'mask-blur',
      input: { source: input.source, radiusPx: normalizeMaskFilterRadius(input.radiusPx) },
    })
  }

  sharpenMask(input: MaskSharpenInput): Promise<AssetResult> {
    return this.process({
      kind: 'mask-sharpen',
      input: {
        source: input.source,
        amount: normalizeMaskFilterAmount(input.amount),
        radiusPx: normalizeMaskFilterRadius(input.radiusPx),
      },
    })
  }

  /**
   * WARP-02/03：局部网格变形的高质量重采样。
   *
   * 直接把输入原样转成 processor operation；参数校验与错误分类都在 Rust 侧
   * （见 `local_warp.rs` 的 `LocalWarpCode`），这里不做第二套判定。
   */
  localWarp(input: LocalWarpInput): Promise<AssetResult> {
    return this.process({ kind: 'local-warp', input })
  }

  /** TEX-01：对象贴图合成。 */
  textureComposite(input: TextureCompositeInput): Promise<AssetResult> {
    return this.process({ kind: 'texture-composite', input })
  }

  async renderDocument(request: RenderRequestSpec): Promise<RenderDocumentResult> {
    if (!this.backend.renderDocument) {
      return { ok: false, code: 'UNSUPPORTED_BACKEND', message: '当前处理器未提供文档渲染能力' }
    }
    const json = await this.backend.renderDocument(JSON.stringify(request))
    return parseRenderResult(json)
  }

  async exportGif(input: GifExportInput): Promise<GifExportResult> {
    if (!this.backend.exportGif) {
      return { ok: false, code: 'UNSUPPORTED_BACKEND', message: '当前处理器未提供 GIF 导出能力' }
    }
    const request = {
      frames: input.frames.map((frame) => ({
        pngBase64: bytesToBase64(frame.png),
        delayMs: frame.delayMs,
      })),
      repeat: input.repeat ?? true,
      ...(input.quality === undefined ? {} : { quality: input.quality }),
    }

    const json = await this.backend.exportGif(JSON.stringify(request))
    return parseGifResult(json)
  }

  async decodePng16(input: Png16DecodeInput): Promise<Png16DecodeResult> {
    if (!this.backend.decodePng16) {
      return { ok: false, code: 'UNSUPPORTED_BACKEND', message: '当前处理器未提供 16 位解码能力' }
    }
    const bytes = await rasterBytes(input.source)
    const json = await this.backend.decodePng16(bytes)
    return parsePng16Json(json)
  }

  async decodePng16AsRgba8(
    input: Png16DecodeInput & Png16DownconvertOptions,
  ): Promise<Png16Rgba8Result | Extract<Png16DecodeResult, { ok: false }>> {
    const decoded = await this.decodePng16(input)
    if (!decoded.ok) return decoded
    const converted = downconvertPng16(decoded.image, {
      toneMap: input.toneMap,
      exposure: input.exposure,
    })
    return { ok: true, ...converted }
  }

  trimPng(input: TrimPngInput): Promise<AssetResult> {
    const threshold = Number.isFinite(input.threshold) ? Math.min(255, Math.max(0, Math.round(input.threshold ?? 1))) : 1
    const padding = Number.isFinite(input.padding) ? Math.min(256, Math.max(0, Math.round(input.padding ?? 0))) : 0
    return this.process({ kind: 'png-trim', input: { source: input.source, threshold, padding } })
  }

  async updatePngMetadata(input: PngMetadataWriteInput): Promise<PngMetadataWriteResult> {
    const result = await this.process({ kind: 'png-metadata-write', input })
    if (result.mimeType === 'application/json') {
      const parsed = JSON.parse(await result.blob.text()) as { ok?: false; error?: { code?: string; message?: string } }
      return {
        ok: false,
        error: {
          code: parsed.error?.code ?? 'WRITE_FAILED',
          message: parsed.error?.message ?? 'PNG metadata write failed',
        },
      }
    }
    return { ok: true, blob: result.blob, changed: result.metadata?.changed === true }
  }

  async apngEncodeBegin(input: ApngEncodeBeginInput): Promise<ApngEncodeBeginResult> {
    return this.encodeSessionJson({ kind: 'apng-encode-begin', input })
  }

  async apngEncodeAddFrame(input: ApngEncodeAddFrameInput): Promise<ApngEncodeAddResult> {
    return this.encodeSessionJson({ kind: 'apng-encode-add-frame', input })
  }

  async apngEncodeCancel(input: ApngEncodeSessionInput): Promise<ApngEncodeCancelResult> {
    return this.encodeSessionJson({ kind: 'apng-encode-cancel', input })
  }

  async apngEncodeFinish(input: ApngEncodeSessionInput): Promise<ApngEncodeFinishResult> {
    const Parsed = await this.encodeSessionJson<{
      ok?: boolean; bytesBase64?: string; frameCount?: number; canvas?: { width: number; height: number }; loopCount?: number; totalDurationMs?: number; error?: { code?: string; message?: string }
    }>({ kind: 'apng-encode-finish', input })
    if (Parsed.ok !== true || typeof Parsed.bytesBase64 !== 'string') {
      return { ok: false, error: { code: Parsed.error?.code ?? 'ENCODE_FAILED', message: Parsed.error?.message ?? 'APNG encode finish failed' } }
    }
    return {
      ok: true,
      blob: new Blob([base64ToBytes(Parsed.bytesBase64).buffer as ArrayBuffer], { type: 'image/png' }),
      frameCount: Parsed.frameCount ?? 0,
      canvas: Parsed.canvas ?? { width: 0, height: 0 },
      loopCount: Parsed.loopCount ?? 0,
      totalDurationMs: Parsed.totalDurationMs ?? 0,
    }
  }

  private async encodeSessionJson<T>(operation: { kind: 'apng-encode-begin' | 'apng-encode-add-frame' | 'apng-encode-finish' | 'apng-encode-cancel'; input: ApngEncodeBeginInput | ApngEncodeAddFrameInput | ApngEncodeSessionInput }): Promise<T> {
    const result = await this.process(operation as never)
    return JSON.parse(await result.blob.text()) as T
  }

  async apngEncode(input: ApngEncodeInput): Promise<ApngEncodeResult> {
    const result = await this.process({ kind: 'apng-encode', input })
    if (result.mimeType === 'application/json') {
      const parsed = JSON.parse(await result.blob.text()) as { ok?: false; error?: { code?: string; message?: string } }
      return { ok: false, error: { code: parsed.error?.code ?? 'ENCODE_FAILED', message: parsed.error?.message ?? 'APNG encode failed' } }
    }
    const metadata = (result.metadata ?? {}) as Partial<{ frameCount: number; canvas: { width: number; height: number }; loopCount: number; totalDurationMs: number }>
    return {
      ok: true,
      blob: result.blob,
      frameCount: metadata.frameCount ?? input.frames.length,
      canvas: metadata.canvas ?? input.canvas,
      loopCount: metadata.loopCount ?? input.loopCount ?? 0,
      totalDurationMs: metadata.totalDurationMs ?? input.frames.reduce((sum, frame) => sum + frame.durationMs, 0),
    }
  }

  async apngExport(input: ApngExportInput): Promise<ApngExportResult> {
    const result = await this.process({ kind: 'apng-export', input })
    if (result.mimeType === 'application/json') {
      const parsed = JSON.parse(await result.blob.text()) as { ok?: false; error?: { code?: string; message?: string } }
      return { ok: false, error: { code: parsed.error?.code ?? 'EXPORT_FAILED', message: parsed.error?.message ?? 'APNG export failed' } }
    }
    const metadata = (result.metadata ?? {}) as Partial<{ changed: boolean; frameCount: number; canvas: { width: number; height: number }; loopCount: number; totalDurationMs: number }>
    return {
      ok: true,
      changed: metadata.changed === true,
      blob: result.blob,
      frameCount: metadata.frameCount ?? 0,
      canvas: metadata.canvas ?? { width: result.width, height: result.height },
      loopCount: metadata.loopCount ?? input.loopCount ?? 0,
      totalDurationMs: metadata.totalDurationMs ?? 0,
    }
  }

  async apngTrim(input: ApngTrimInput): Promise<ApngTrimResult> {
    const result = await this.process({ kind: 'apng-trim', input })
    if (result.mimeType === 'application/json') {
      const parsed = JSON.parse(await result.blob.text()) as { ok?: false; error?: { code?: string; message?: string } }
      return { ok: false, error: { code: parsed.error?.code ?? 'TRIM_FAILED', message: parsed.error?.message ?? 'APNG trim failed' } }
    }
    const metadata = (result.metadata ?? {}) as Partial<{
      changed: boolean; fromCanvas: ApngTrimCanvasLike; toCanvas: ApngTrimCanvasLike; frameCount: number; totalDurationMs: number; loopCount: number; frames: readonly ApngTrimFrameInfo[]
    }>
    return {
      ok: true,
      changed: metadata.changed === true,
      blob: result.blob,
      fromCanvas: metadata.fromCanvas ?? { width: result.width, height: result.height },
      toCanvas: metadata.toCanvas ?? { width: result.width, height: result.height },
      frameCount: metadata.frameCount ?? 0,
      totalDurationMs: metadata.totalDurationMs ?? 0,
      loopCount: metadata.loopCount ?? 0,
      frames: metadata.frames ?? [],
    }
  }

  async apngAlign(input: ApngAlignInput): Promise<ApngAlignResult> {
    const result = await this.process({ kind: 'apng-align', input })
    if (result.mimeType === 'application/json') {
      const parsed = JSON.parse(await result.blob.text()) as { ok?: false; error?: { code?: string; message?: string } }
      return { ok: false, error: { code: parsed.error?.code ?? 'ALIGN_FAILED', message: parsed.error?.message ?? 'APNG align failed' } }
    }
    const metadata = (result.metadata ?? {}) as Partial<{
      changed: boolean; fromCanvas: ApngAlignCanvasLike; toCanvas: ApngAlignCanvasLike; referenceFrame: number
      anchor: 'top-left' | 'center'; mode: ApngAlignMode; referenceAnchor: ApngAlignPoint; suggestedTarget: ApngAlignPoint
      globalDelta: ApngAlignPoint; frameCount: number; totalDurationMs: number; loopCount: number; frames: readonly ApngAlignFrameInfo[]
    }>
    return {
      ok: true,
      changed: metadata.changed === true,
      blob: result.blob,
      fromCanvas: metadata.fromCanvas ?? { width: result.width, height: result.height },
      toCanvas: metadata.toCanvas ?? { width: result.width, height: result.height },
      referenceFrame: metadata.referenceFrame ?? input.options.referenceFrame,
      anchor: metadata.anchor ?? input.options.anchor,
      mode: metadata.mode ?? input.options.mode ?? 'fixed-anchor',
      referenceAnchor: metadata.referenceAnchor ?? { x: 0, y: 0 },
      suggestedTarget: metadata.suggestedTarget ?? { x: 0, y: 0 },
      globalDelta: metadata.globalDelta ?? { x: 0, y: 0 },
      frameCount: metadata.frameCount ?? 0,
      totalDurationMs: metadata.totalDurationMs ?? 0,
      loopCount: metadata.loopCount ?? 0,
      frames: metadata.frames ?? [],
    }
  }

  async apngFrames(input: ApngFramesInput): Promise<ApngFramesResult> {
    const result = await this.process({ kind: 'apng-frames', input })
    return JSON.parse(await result.blob.text()) as ApngFramesResult
  }

  async apngInfo(input: ApngInfoInput): Promise<ApngInfoResult> {
    const result = await this.process({ kind: 'apng-info', input })
    return JSON.parse(await result.blob.text()) as ApngInfoResult
  }

  async imageMetadata(input: ImageMetadataInput): Promise<ImageMetadataResult> {
    const result = await this.process({ kind: 'image-metadata', input: { source: input.source } })
    const text = await result.blob.text()
    return JSON.parse(text) as ImageMetadataResult
  }

  async pngMetadata(input: PngMetadataInput): Promise<PngMetadataResult> {
    const result = await this.process({ kind: 'png-metadata', input: { source: input.source } })
    const text = await result.blob.text()
    return JSON.parse(text) as PngMetadataResult
  }

  materializeSelectionMask(input: SelectionMaskInput): Promise<AssetResult> {
    return this.process({ kind: 'selection-mask', input })
  }

  combineSelection(input: SelectionCombineInput): Promise<AssetResult> {
    return this.process({ kind: 'selection-combine', input })
  }

  refineSelection(input: SelectionRefineInput): Promise<AssetResult> {
    return this.process({ kind: 'selection-refine', input })
  }

  liquify(input: LiquifyInput): Promise<AssetResult> {
    return this.process({ kind: 'liquify', input })
  }

  brush(input: BrushInput): Promise<AssetResult> {
    return this.process({ kind: 'brush', input })
  }

  removeBackground(input: CutoutInput): Promise<AssetResult> {
    return this.process({ kind: 'remove-background', input })
  }

  solidKey(input: SolidKeyInput): Promise<AssetResult> {
    return this.process({ kind: 'solid-key', input })
  }

  decontaminateColor(input: DecontaminateColorInput): Promise<AssetResult> {
    return this.process({ kind: 'decontaminate-color', input })
  }

  guidedMatting(input: GuidedMattingInput): Promise<AssetResult> {
    return this.process({ kind: 'guided-matting', input })
  }

  async packProject(requestJson: string): Promise<Uint8Array> {
    this.assertReady('export')
    if (!this.backend.packProject) {
      throw new ImageProcessorError('RUNTIME_ERROR', 'Rust/WASM project pack ABI is unavailable')
    }
    return await this.backend.packProject(requestJson)
  }

  async unpackProject(bytes: Uint8Array): Promise<string> {
    this.assertReady('export')
    if (!this.backend.unpackProject) {
      throw new ImageProcessorError('RUNTIME_ERROR', 'Rust/WASM project unpack ABI is unavailable')
    }
    return await this.backend.unpackProject(bytes)
  }

  async export(input: ExportInput): Promise<Blob> {
    this.assertReady('export')
    // 导出只声明 `kind: 'export'`，不带 capability：带 `capability` 限定的规则
    // 不会命中导出（见 `ProcessorFailureInjection.plan` 的严格匹配）。
    const injection = this.failureInjection?.plan('export')
    try {
      return await this.runCancelable(async () => {
        if (injection?.delayMs) await sleep(injection.delayMs)
        if (injection?.error) throw injection.error
        return await this.backend.export(input)
      })
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error
      throw new ImageProcessorError('RUNTIME_ERROR', 'Rust/WASM processor export failed', { cause: error })
    }
  }

  async dispose(): Promise<void> {
    this.cancelPending('Processor disposed')
    await this.backend.dispose?.()
    this.state.initialized = false
  }

  cancelPending(reason?: string): void {
    this.cancelJobs(reason ?? 'Processor job canceled')
  }

  /**
   * Cancel only the jobs started through `forScope(scopeId)`: their promises are
   * rejected here, and unrelated root-processor jobs keep running.
   *
   * Deliberate limit: this is precise at the **promise layer only**. The backend
   * is *not* notified for a scoped cancel, because the current Rust/WASM backend
   * contract only offers a coarse, global cancel — `playground/rust-wasm-processor.ts`
   * implements it as `generation++`, and every in-flight operation fails
   * `assertGeneration`, which would abort unrelated sibling jobs too. Backend-level
   * scope precision needs a scope-aware cancel in the backend ABI (out of scope here).
   * Until then, a scoped cancel leaves the backend free to finish that work; the
   * result is discarded by the caller's own target/revision validation.
   */
  cancelScope(scopeId: string, reason?: string): void {
    this.cancelJobs(reason ?? 'Processor job scope canceled', scopeId)
  }

  private cancelJobs(reason: string, scopeId?: string): void {
    const error = new Error(reason)
    error.name = 'AbortError'
    for (const [jobId, job] of [...this.state.pendingJobs]) {
      if (scopeId !== undefined && job.scopeId !== scopeId) continue
      this.state.pendingJobs.delete(jobId)
      job.cancel(error)
    }
    // Only a full clear may invalidate backend-level work. Notifying the backend
    // for a scoped cancel would globally abort every in-flight job (see above).
    if (scopeId === undefined) this.backend.cancelPending?.(reason)
  }

  private async process(operation: ProcessorOperation): Promise<AssetResult> {
    this.assertReady(operationCapability(operation.kind))
    const injection = this.failureInjection?.plan(operation.kind, operationCapability(operation.kind))
    try {
      return await this.runCancelable(async () => {
        if (injection?.delayMs) await sleep(injection.delayMs)
        if (injection?.error) throw injection.error
        return await this.backend.process(operation)
      })
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error
      if (error instanceof ImageProcessorError) throw error
      throw new ImageProcessorError('RUNTIME_ERROR', `Rust/WASM processor ${operation.kind} failed`, { cause: error })
    }
  }

  private runCancelable<T>(run: () => Promise<T>): Promise<T> {
    const jobId = this.state.nextJobId++
    let cancel!: (error: Error) => void
    const canceled = new Promise<never>((_, reject) => { cancel = reject })
    this.state.pendingJobs.set(jobId, { cancel, scopeId: this.scopeId })
    let work: Promise<T>
    try {
      work = Promise.resolve(run())
    } catch (error) {
      work = Promise.reject(error)
    }
    return Promise.race([work, canceled]).finally(() => this.state.pendingJobs.delete(jobId))
  }

  private assertReady(capability: ProcessorCapability): void {
    if (!this.state.initialized) {
      throw new ImageProcessorError('NOT_INITIALIZED', 'Rust/WASM processor is not initialized', { capability })
    }
    if (!this.capabilities.has(capability)) {
      throw new ImageProcessorError('UNSUPPORTED', `Rust/WASM processor does not support ${capability}`, { capability })
    }
  }
}


function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}


function operationCapability(kind: ProcessorOperation['kind']): import('./types.js').ProcessorCapability {
  if (kind === 'apng-encode-begin' || kind === 'apng-encode-add-frame' || kind === 'apng-encode-finish' || kind === 'apng-encode-cancel') return 'apng-encode-stream'
  return kind
}
