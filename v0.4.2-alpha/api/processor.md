<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/api/processor/ · 版本 v0.4.2-alpha · 源文件 由 src 的公开导出类型生成 -->

# 图像处理器

> Rust WASM 图像处理器客户端、栅格化输入与错误分类。

- 导入路径：`@jkin8010/canvasforge-editor/processor`
- 源码入口：`src/processor/index.ts`
- 导出符号：151 个，来自 21 个模块

本页由 `pnpm docs:api` 从类型声明实时抽取，不作手工编辑。

## 函数（18）

### `apngFrameDataUrl`

```ts
function apngFrameDataUrl(frame: Pick<ApngDecodedFrame, 'pngBase64'>): string
```

来源：`src/processor/apng-frame-types.ts:46`

### `classifyProcessorError`

```ts
function classifyProcessorError(error: unknown): ClassifiedProcessorError
```

把任意抛出物归类成稳定错误码 + 参数 + 诊断详情（**不做任何英文消息匹配**）。

来源：`src/processor/error-codes.ts:113`

### `createProcessorAssetPatches`

```ts
function createProcessorAssetPatches(assetId: string, result: AssetResult): Promise<readonly DocumentPatch[]>
```

来源：`src/processor/processor-result.ts:48`

### `createProcessorDocumentAsset`

```ts
function createProcessorDocumentAsset(assetId: string, result: AssetResult): Promise<DocumentAsset>
```

来源：`src/processor/processor-result.ts:66`

### `createProcessorResultPatches`

```ts
function createProcessorResultPatches(document: EditorDocument, layerId: string, result: AssetResult, options: ProcessorResultPatchOptions = {}): Promise<{ assetId: string; patches: readonly DocumentPatch[] }>
```

Converts a processor result into a portable document update. The result is
embedded as a data asset so undo/redo does not depend on a transient WASM
buffer or an external URL that may later disappear.

来源：`src/processor/processor-result.ts:15`

### `createRustWasmProcessingBackend`

```ts
function createRustWasmProcessingBackend(options: RustWasmProcessorOptions = {}): RustWasmProcessorBackend
```

导出 backend 工厂：Host 需要在自己的层包装它（例如 Playground 的状态跟踪、
或宿主应用的错误上报），而不是被迫复制整套操作映射。

来源：`src/processor/rust-wasm/processor.ts:66`

### `createRustWasmProcessor`

```ts
function createRustWasmProcessor(options: RustWasmProcessorOptions = {}): ImageProcessor
```

创建 Rust/WASM 图像处理器。

由 Host 调用，再把结果作为 `processor` 传给 `EditorWorkspace`。

```ts
const processor = createRustWasmProcessor({
  wasmUrl: '/_next/static/rust-wasm/rust_wasm_processor_bg.wasm',
})
```

未初始化时 `capabilities` 为空，编辑器会据此禁用依赖像素处理的功能
（导出、滤镜、局部网格等）而不是静默失败。

来源：`src/processor/rust-wasm/processor.ts:58`

### `createRustWasmProcessorBackend`

```ts
function createRustWasmProcessorBackend(host: RustWasmProcessorHost, options: RustWasmProcessorBackendOptions = {}): RustWasmProcessorBackend
```

Converts the browser-side WASM facade into the generic processor backend.
Blob conversion happens at this boundary; no Rust/WASM object is exposed to
Editor Core or persisted in the document.

来源：`src/processor/rust-wasm-backend.ts:41`

### `defaultRasterizer`

```ts
function defaultRasterizer(): RasterizeToPng | undefined
```

默认光栅化器必须**稳定同一实例**，否则按实例隔离的缓存每次都是新的、命中率恒为 0。
无 DOM 环境返回 `undefined`（且不记忆，方便测试随后 stub 出浏览器能力）。

来源：`src/processor/raster-input.ts:78`

### `describeErrorChain`

```ts
function describeErrorChain(error: unknown): string
```

原始内部消息链（含 `cause`），供诊断与 `<details>` 次要展示。
它**不是**用户主文案：UI 只把它放在折叠的"详情"里。

来源：`src/processor/error-codes.ts:132`

### `ensureRasterPng`

```ts
function ensureRasterPng(bytes: Uint8Array, options: RasterizeInputOptions = {}, rasterize: RasterizeToPng | undefined = defaultRasterizer()): Promise<Uint8Array>
```

保证字节是 Rust/WASM 可解码的 PNG。

来源：`src/processor/raster-input.ts:156`

### `inspectPngWithRust`

```ts
function inspectPngWithRust(bytes: Uint8Array, options: RustWasmProcessorOptions = {}): Promise<{ width: number; height: number }>
```

来源：`src/processor/rust-wasm/processor.ts:230`

### `isPngBytes`

```ts
function isPngBytes(bytes: Uint8Array): boolean
```

来源：`src/processor/raster-input.ts:112`

### `normalizeGuidedMattingRoi`

```ts
function normalizeGuidedMattingRoi(roi: GuidedMattingRoi, width: number, height: number): GuidedMattingRoi
```

来源：`src/processor/guided-matting.ts:3`

### `processorErrorKey`

```ts
function processorErrorKey(code: ProcessorErrorCode, params?: Readonly<Record<string, string>>): string
```

处理器错误码 → i18n key（带参数时选对应模板）。

来源：`src/processor/error-codes.ts:49`

### `rasterBytes`

```ts
function rasterBytes(source: {
  readonly blob: Blob
  readonly mimeType?: string
  readonly width?: number
  readonly height?: number
}): Promise<Uint8Array>
```

处理器边界上“Blob → 可解码 PNG 字节”的唯一实现。

`createRustWasmProcessorBackend` 与 playground 的宿主后端都调用它，避免两处各自
复制字节提取逻辑（正是这种复制让 playground 长期绕过归一化）。

来源：`src/processor/raster-input.ts:98`

### `resolveBrowserRasterizer`

```ts
function resolveBrowserRasterizer(): RasterizeToPng | undefined
```

返回可用的浏览器光栅化器；在无 DOM 的环境（node/vitest）返回 `undefined`。

来源：`src/processor/raster-input.ts:123`

### `validateGuidedMattingInput`

```ts
function validateGuidedMattingInput(input: GuidedMattingInput): readonly string[]
```

来源：`src/processor/guided-matting.ts:11`

## 类（4）

### `ImageProcessorError`

```ts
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
```

来源：`src/processor/image-processor.ts:52`

### `ProcessorBoundaryError`

```ts
export class ProcessorBoundaryError extends Error {
  readonly code: ProcessorErrorCode
  readonly capability?: ProcessorCapability

  constructor(
    code: ProcessorErrorCode,
    message: string,
    options?: ErrorOptions & { capability?: ProcessorCapability },
  ) {
    super(message, options)
    this.name = 'ProcessorBoundaryError'
    this.code = code
    this.capability = options?.capability
  }
}
```

边界处的显式分类错误：UI 层的守卫（目标在处理期间变化、目标状态不允许等）用它携带稳定 code，
原始英文 message 只作为诊断详情 —— 不再是用户看到的主文案。

来源：`src/processor/error-codes.ts:69`

### `ProcessorFailureInjection`

```ts
export class ProcessorFailureInjection implements ProcessorFailureInjector {
  private readonly isEnabled: () => boolean
  private rule: ProcessorInjectionRule | null = null
  private remaining = 0
  private fired = 0

  constructor(options: ProcessorFailureInjectionOptions = {}) {
    this.isEnabled = options.isEnabled ?? (() => true)
  }

  get enabled(): boolean {
    return this.isEnabled()
  }

  arm(rule: ProcessorInjectionRule): void {
    if (!this.enabled) {
      throw new Error('Processor failure injection is disabled: the injected gate returned false.')
    }
    if (rule.afterJobs !== undefined && (!Number.isInteger(rule.afterJobs) || rule.afterJobs < 0)) {
      throw new Error('Processor failure injection requires afterJobs to be a non-negative integer')
    }
    if (rule.delayMs !== undefined && (!Number.isFinite(rule.delayMs) || rule.delayMs < 0)) {
      throw new Error('Processor failure injection requires delayMs to be a non-negative number')
    }
    if (rule.delayMs === undefined && rule.error === undefined) {
      throw new Error('Processor failure injection requires delayMs or error')
    }
    this.rule = rule
    this.remaining = rule.afterJobs ?? 0
  }

  disarm(): void {
    this.rule = null
    this.remaining = 0

```

来源：`src/processor/processor-failure-injection.ts:65`

### `RustWasmImageProcessor`

```ts
export class RustWasmImageProcessor implements ImageProcessor {
  private readonly state: ProcessorSharedState
  private readonly scopeId: string | undefined
  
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

  
  get jobScopeId(): string | undefined { return this.scopeId }

  forScope(scopeId: string): ImageProcessor {
    return new RustWasmImageProcessor(this.backend, {
      sharedState: this.state,
      scopeId,
      failureInjection: this.failureInjection,

```

来源：`src/processor/image-processor.ts:301`

## 常量与实例（3）

### `PROCESSOR_ERROR_CODES`

```ts
const PROCESSOR_ERROR_CODES: readonly ["processor-unavailable", "operation-unsupported", "document-invalid", "target-changed", "mask-already-present", "mask-save-conflict", "processing-failed", "unknown"]
```

处理器错误的**稳定错误码**（i18n 规范 §2：Core/Processor 返回可本地化的稳定 code 与参数，
UI 在展示层翻译；日志保留 code，**不依赖英文消息匹配**）。

约束：
- code 集中定义、可枚举、不随文案变化；文案只存在于语言包里（`editor.processorError.*`）；
- 归类只看**类型化的 code**（`ImageProcessorError.code` / 后端 facade 的 `code` / 本文件的两个
  边界错误类），**绝不**匹配 `error.message` 的英文；
- 与**面板级**提示区分：例如 P2-1 的交互冲突提示
  `panel.canvasforge.builtin.masks.error.interactionBusy` 由面板自己带 key，不是处理器错误码。

来源：`src/processor/error-codes.ts:15`

### `RASTER_CACHE_MAX_ENTRIES`

```ts
const RASTER_CACHE_MAX_ENTRIES: 16
```

每个光栅化器最多保留的缓存条目数（LRU 淘汰最久未使用者）。

来源：`src/processor/raster-input.ts:38`

### `RASTER_CACHE_MAX_PAYLOAD_BYTES`

```ts
const RASTER_CACHE_MAX_PAYLOAD_BYTES: number
```

超过该体积的载荷不进缓存：实测 SVG 载荷 395–841 B，超大输入不该被复制成键。

来源：`src/processor/raster-input.ts:40`

## 类型别名（126）

### `ApngAlignCanvas`

```ts
export interface ApngAlignCanvas {
  readonly width: number
  readonly height: number
}
```

来源：`src/processor/apng-align-types.ts:25`

### `ApngAlignError`

```ts
export interface ApngAlignError {
  readonly ok: false
  readonly error: { readonly code: string; readonly message: string }
}
```

来源：`src/processor/apng-align-types.ts:64`

### `ApngAlignFrameInfo`

```ts
export interface ApngAlignFrameInfo {
  readonly index: number
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly durationMs: number
  readonly anchorX: number
  readonly anchorY: number
}
```

来源：`src/processor/apng-align-types.ts:30`

### `ApngAlignInput`

```ts
export interface ApngAlignInput {
  readonly source: ProcessorSource
  readonly options: ApngAlignOptions
}
```

来源：`src/processor/apng-align-types.ts:20`

### `ApngAlignMode`

```ts
export type ApngAlignMode = 'fixed-anchor' | 'preserve-motion'
```

APNG-D73-01：参考帧 + 固定锚点对齐（统一画布、非负 offset）。

来源：`src/processor/apng-align-types.ts:4`

### `ApngAlignOptions`

```ts
export interface ApngAlignOptions {
  readonly referenceFrame: number
  readonly anchor: 'top-left' | 'center'
  
  readonly mode?: ApngAlignMode
  
  readonly target?: ApngAlignTarget
}
```

来源：`src/processor/apng-align-types.ts:11`

### `ApngAlignPoint`

```ts
export interface ApngAlignPoint {
  readonly x: number
  readonly y: number
}
```

来源：`src/processor/apng-align-types.ts:41`

### `ApngAlignResult`

```ts
export type ApngAlignResult = ApngAlignSuccess | ApngAlignError
```

来源：`src/processor/apng-align-types.ts:69`

### `ApngAlignSuccess`

```ts
export interface ApngAlignSuccess {
  readonly ok: true
  readonly changed: boolean
  readonly blob: Blob
  readonly fromCanvas: ApngAlignCanvas
  readonly toCanvas: ApngAlignCanvas
  readonly referenceFrame: number
  readonly anchor: 'top-left' | 'center'
  readonly mode: ApngAlignMode
  readonly referenceAnchor: ApngAlignPoint
  readonly suggestedTarget: ApngAlignPoint
  readonly globalDelta: ApngAlignPoint
  readonly frameCount: number
  readonly totalDurationMs: number
  readonly loopCount: number
  readonly frames: readonly ApngAlignFrameInfo[]
}
```

来源：`src/processor/apng-align-types.ts:46`

### `ApngAlignTarget`

```ts
export interface ApngAlignTarget {
  readonly x: number
  readonly y: number
}
```

来源：`src/processor/apng-align-types.ts:6`

### `ApngCanvasSize`

```ts
export interface ApngCanvasSize {
  readonly width: number
  readonly height: number
}
```

来源：`src/processor/apng-frame-types.ts:22`

### `ApngDecodedFrame`

```ts
export interface ApngDecodedFrame {
  readonly index: number
  readonly durationMs: number
  readonly disposeOp: number
  readonly disposeOpName: string
  readonly blendOp: number
  readonly blendOpName: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly pngBase64: string
}
```

来源：`src/processor/apng-frame-types.ts:8`

### `ApngEncodeAddFrameInput`

```ts
export interface ApngEncodeAddFrameInput {
  readonly sessionId: number
  readonly pngBase64: string
  readonly durationMs: number
}
```

来源：`src/processor/apng-stream-types.ts:13`

### `ApngEncodeAddResult`

```ts
export type ApngEncodeAddResult = ApngEncodeAddSuccess | ApngStreamError
```

来源：`src/processor/apng-stream-types.ts:58`

### `ApngEncodeAddSuccess`

```ts
export interface ApngEncodeAddSuccess {
  readonly ok: true
  readonly added: number
  readonly frameCount: number
  readonly totalDurationMs: number
}
```

来源：`src/processor/apng-stream-types.ts:36`

### `ApngEncodeBeginInput`

```ts
export interface ApngEncodeBeginInput {
  readonly canvas: ApngEncodeCanvas
  readonly loopCount?: number
  readonly frameCount: number
}
```

来源：`src/processor/apng-stream-types.ts:7`

### `ApngEncodeBeginResult`

```ts
export type ApngEncodeBeginResult = ApngEncodeBeginSuccess | ApngStreamError
```

来源：`src/processor/apng-stream-types.ts:57`

### `ApngEncodeBeginSuccess`

```ts
export interface ApngEncodeBeginSuccess {
  readonly ok: true
  readonly sessionId: number
  readonly frameCount: number
  readonly canvas: ApngEncodeCanvas
  readonly loopCount: number
}
```

来源：`src/processor/apng-stream-types.ts:28`

### `ApngEncodeCancelResult`

```ts
export type ApngEncodeCancelResult = ApngEncodeCancelSuccess | ApngStreamError
```

来源：`src/processor/apng-stream-types.ts:60`

### `ApngEncodeCancelSuccess`

```ts
export interface ApngEncodeCancelSuccess {
  readonly ok: true
  readonly cancelled: boolean
}
```

来源：`src/processor/apng-stream-types.ts:52`

### `ApngEncodeCanvas`

```ts
export interface ApngEncodeCanvas {
  readonly width: number
  readonly height: number
}
```

VIDEO-01：帧序列 → APNG 编码。

来源：`src/processor/apng-encode-types.ts:2`

### `ApngEncodeError`

```ts
export interface ApngEncodeError {
  readonly ok: false
  readonly error: { readonly code: string; readonly message: string }
}
```

来源：`src/processor/apng-encode-types.ts:27`

### `ApngEncodeFinishResult`

```ts
export type ApngEncodeFinishResult = ApngEncodeFinishSuccess | ApngStreamError
```

来源：`src/processor/apng-stream-types.ts:59`

### `ApngEncodeFinishSuccess`

```ts
export interface ApngEncodeFinishSuccess {
  readonly ok: true
  readonly blob: Blob
  readonly frameCount: number
  readonly canvas: ApngEncodeCanvas
  readonly loopCount: number
  readonly totalDurationMs: number
}
```

来源：`src/processor/apng-stream-types.ts:43`

### `ApngEncodeFrame`

```ts
export interface ApngEncodeFrame {
  readonly pngBase64: string
  readonly durationMs: number
}
```

来源：`src/processor/apng-encode-types.ts:7`

### `ApngEncodeInput`

```ts
export interface ApngEncodeInput {
  readonly canvas: ApngEncodeCanvas
  readonly loopCount?: number
  readonly frames: readonly ApngEncodeFrame[]
}
```

来源：`src/processor/apng-encode-types.ts:12`

### `ApngEncodeResult`

```ts
export type ApngEncodeResult = ApngEncodeSuccess | ApngEncodeError
```

来源：`src/processor/apng-encode-types.ts:32`

### `ApngEncodeSessionInput`

```ts
export interface ApngEncodeSessionInput {
  readonly sessionId: number
}
```

来源：`src/processor/apng-stream-types.ts:19`

### `ApngEncodeSuccess`

```ts
export interface ApngEncodeSuccess {
  readonly ok: true
  readonly blob: Blob
  readonly frameCount: number
  readonly canvas: ApngEncodeCanvas
  readonly loopCount: number
  readonly totalDurationMs: number
}
```

来源：`src/processor/apng-encode-types.ts:18`

### `ApngExportCanvas`

```ts
export interface ApngExportCanvas {
  readonly width: number
  readonly height: number
}
```

来源：`src/processor/apng-export-types.ts:10`

### `ApngExportError`

```ts
export interface ApngExportError {
  readonly ok: false
  readonly error: { readonly code: string; readonly message: string }
}
```

来源：`src/processor/apng-export-types.ts:25`

### `ApngExportInput`

```ts
export interface ApngExportInput {
  readonly source: ProcessorSource
  
  readonly loopCount?: number
}
```

E6-APNG-04：APNG 导出（loop 参数）。

来源：`src/processor/apng-export-types.ts:4`

### `ApngExportResult`

```ts
export type ApngExportResult = ApngExportSuccess | ApngExportError
```

来源：`src/processor/apng-export-types.ts:30`

### `ApngExportSuccess`

```ts
export interface ApngExportSuccess {
  readonly ok: true
  readonly changed: boolean
  readonly blob: Blob
  readonly frameCount: number
  readonly canvas: ApngExportCanvas
  readonly loopCount: number
  readonly totalDurationMs: number
}
```

来源：`src/processor/apng-export-types.ts:15`

### `ApngFrame`

```ts
export interface ApngFrame {
  readonly index: number
  readonly sequenceNumber: number
  readonly width: number
  readonly height: number
  readonly xOffset: number
  readonly yOffset: number
  readonly delayNum: number
  readonly delayDen: number
  readonly delayMs: number
  readonly disposeOp: number
  readonly disposeOpName: string
  readonly blendOp: number
  readonly blendOpName: string
  readonly dataChunks: number
  readonly dataBytes: number
  readonly usesDefaultImage: boolean
}
```

来源：`src/processor/apng-types.ts:8`

### `ApngFramesError`

```ts
export interface ApngFramesError {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
  }
}
```

来源：`src/processor/apng-frame-types.ts:36`

### `ApngFramesInput`

```ts
export interface ApngFramesInput {
  readonly source: ProcessorSource
}
```

E6-APNG-02：Rust `apng_frames` 解码/合成结果。

来源：`src/processor/apng-frame-types.ts:4`

### `ApngFramesResult`

```ts
export type ApngFramesResult = ApngFramesSuccess | ApngFramesError
```

来源：`src/processor/apng-frame-types.ts:44`

### `ApngFramesSuccess`

```ts
export interface ApngFramesSuccess {
  readonly ok: true
  readonly animated: boolean
  readonly canvas: ApngCanvasSize
  readonly loopCount: number
  readonly totalDurationMs: number
  readonly frames: readonly ApngDecodedFrame[]
}
```

来源：`src/processor/apng-frame-types.ts:27`

### `ApngInfoError`

```ts
export interface ApngInfoError {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
  }
}
```

来源：`src/processor/apng-types.ts:38`

### `ApngInfoInput`

```ts
export interface ApngInfoInput {
  readonly source: ProcessorSource
}
```

E6-APNG-01：Rust `apng_info` 的结构化镜像（只读）。

来源：`src/processor/apng-types.ts:4`

### `ApngInfoResult`

```ts
export type ApngInfoResult = ApngInfoSuccess | ApngInfoError
```

来源：`src/processor/apng-types.ts:46`

### `ApngInfoSuccess`

```ts
export interface ApngInfoSuccess {
  readonly ok: true
  readonly animated: boolean
  readonly width: number
  readonly height: number
  readonly loopCount: number
  readonly numFrames: number
  readonly frames: readonly ApngFrame[]
  readonly diagnostics: readonly unknown[]
}
```

来源：`src/processor/apng-types.ts:27`

### `ApngStreamError`

```ts
export interface ApngStreamError {
  readonly ok: false
  readonly error: { readonly code: string; readonly message: string }
}
```

来源：`src/processor/apng-stream-types.ts:23`

### `ApngTrimCanvas`

```ts
export interface ApngTrimCanvas {
  readonly width: number
  readonly height: number
}
```

来源：`src/processor/apng-trim-types.ts:15`

### `ApngTrimError`

```ts
export interface ApngTrimError {
  readonly ok: false
  readonly error: { readonly code: string; readonly message: string }
}
```

来源：`src/processor/apng-trim-types.ts:41`

### `ApngTrimFrameInfo`

```ts
export interface ApngTrimFrameInfo {
  readonly index: number
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly durationMs: number
}
```

来源：`src/processor/apng-trim-types.ts:20`

### `ApngTrimInput`

```ts
export interface ApngTrimInput {
  readonly source: ProcessorSource
  readonly options: ApngTrimOptions
}
```

来源：`src/processor/apng-trim-types.ts:10`

### `ApngTrimOptions`

```ts
export interface ApngTrimOptions {
  readonly threshold: number
  readonly padding: number
  readonly anchor: 'top-left' | 'center'
}
```

E6-APNG-03：APNG 帧批量 Trim。

来源：`src/processor/apng-trim-types.ts:4`

### `ApngTrimResult`

```ts
export type ApngTrimResult = ApngTrimSuccess | ApngTrimError
```

来源：`src/processor/apng-trim-types.ts:46`

### `ApngTrimSuccess`

```ts
export interface ApngTrimSuccess {
  readonly ok: true
  readonly changed: boolean
  readonly blob: Blob
  readonly fromCanvas: ApngTrimCanvas
  readonly toCanvas: ApngTrimCanvas
  readonly frameCount: number
  readonly totalDurationMs: number
  readonly loopCount: number
  readonly frames: readonly ApngTrimFrameInfo[]
}
```

来源：`src/processor/apng-trim-types.ts:29`

### `AssetResult`

```ts
export interface AssetResult {
  readonly assetId: string
  readonly blob: Blob
  readonly width: number
  readonly height: number
  readonly mimeType: string
  readonly sourceOperation?: string
  readonly metadata?: Readonly<Record<string, unknown>>
}
```

来源：`src/processor/types.ts:25`

### `BrushInput`

```ts
export interface BrushInput {
  readonly source: ProcessorSource
  readonly originalSource?: ProcessorSource
  readonly strokes: readonly BrushStroke[]
  readonly mode: 'paint' | 'erase' | 'restore' | 'refine'
}
```

来源：`src/processor/types.ts:153`

### `ClassifiedProcessorError`

```ts
export interface ClassifiedProcessorError {
  
  readonly code: ProcessorErrorCode
  
  readonly params?: Readonly<Record<string, string>>
  
  readonly detail: string
}
```

来源：`src/processor/error-codes.ts:56`

### `CutoutInput`

```ts
export interface CutoutInput {
  readonly source: ProcessorSource
  readonly parameters?: Readonly<Record<string, unknown>>
}
```

来源：`src/processor/types.ts:170`

### `ExifData`

```ts
export interface ExifData {
  readonly byteOrder: string
  readonly ifd0: readonly ExifField[]
  readonly exif: readonly ExifField[]
  readonly gps: readonly ExifField[]
}
```

来源：`src/processor/image-metadata-types.ts:29`

### `ExifField`

```ts
export interface ExifField {
  readonly tag: number
  readonly tagHex: string
  readonly name: string
  readonly fieldType: number
  readonly typeName: string
  readonly count: number
  readonly value: unknown
  readonly formatted: string
  readonly pointer?: 'exif' | 'gps' | 'interop'
}
```

来源：`src/processor/image-metadata-types.ts:17`

### `ExportInput`

```ts
export interface ExportInput {
  readonly source: ProcessorSource
  readonly format: 'image/png' | 'image/jpeg' | 'image/webp'
  readonly quality?: number
}
```

来源：`src/processor/types.ts:211`

### `FilterInput`

```ts
export interface FilterInput {
  readonly source: ProcessorSource
  readonly filter: string
  readonly parameters?: Readonly<Record<string, unknown>>
}
```

来源：`src/processor/types.ts:42`

### `GuidedMattingInput`

```ts
export interface GuidedMattingInput {
  readonly source: ProcessorSource
  readonly mask?: ProcessorSource
  readonly roi: GuidedMattingRoi
  readonly prompts: readonly GuidedMattingPrompt[]
  readonly mode?: 'trimap' | 'matte'
  
  readonly unknownBandRadius?: number
}
```

来源：`src/processor/types.ts:201`

### `GuidedMattingPrompt`

```ts
export type GuidedMattingPrompt =
  | { readonly kind: 'foreground' | 'background'; readonly geometry: { readonly kind: 'point'; readonly x: number; readonly y: number } }
  | { readonly kind: 'foreground' | 'background'; readonly geometry: { readonly kind: 'stroke'; readonly points: readonly { readonly x: number; readonly y: number }[] } }
  | { readonly kind: 'foreground' | 'background'; readonly geometry: { readonly kind: 'rect'; readonly x: number; readonly y: number; readonly width: number; readonly height: number } }
```

来源：`src/processor/types.ts:196`

### `GuidedMattingRoi`

```ts
export interface GuidedMattingRoi {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}
```

来源：`src/processor/types.ts:189`

### `ImageChannel`

```ts
export type ImageChannel = 'red' | 'green' | 'blue' | 'alpha'
```

来源：`src/processor/types.ts:48`

### `ImageMetadataDiagnostic`

```ts
export interface ImageMetadataDiagnostic {
  readonly code: string
  readonly severity: 'info' | 'warning' | 'error'
  readonly message: string
  readonly ifd?: string
  readonly chunk?: string
}
```

来源：`src/processor/image-metadata-types.ts:9`

### `ImageMetadataError`

```ts
export interface ImageMetadataError {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
    readonly chunk?: string
  }
}
```

来源：`src/processor/image-metadata-types.ts:57`

### `ImageMetadataInput`

```ts
export interface ImageMetadataInput {
  readonly source: ProcessorSource
}
```

E5-METADATA-02：Rust `image_metadata` 统一结构（PNG / JPEG + Exif/TIFF）。

来源：`src/processor/image-metadata-types.ts:5`

### `ImageMetadataResult`

```ts
export type ImageMetadataResult = ImageMetadataSuccess | ImageMetadataError
```

来源：`src/processor/image-metadata-types.ts:66`

### `ImageMetadataSuccess`

```ts
export interface ImageMetadataSuccess {
  readonly ok: true
  readonly format: 'png' | 'jpeg'
  readonly width: number
  readonly height: number
  readonly chunks?: readonly PngMetadataChunk[]
  readonly png?: PngMetadataSuccess
  readonly jpegSegments?: readonly JpegSegment[]
  readonly exif?: ExifData
  readonly crcValid?: boolean
  readonly diagnostics: readonly ImageMetadataDiagnostic[]
}
```

来源：`src/processor/image-metadata-types.ts:44`

### `ImageProcessor`

```ts
export interface ImageProcessor {
  readonly version: string
  readonly capabilities: ReadonlySet<ProcessorCapability>
  initialize(): Promise<void>
  
  packProject?(requestJson: string): Promise<Uint8Array>
  
  unpackProject?(bytes: Uint8Array): Promise<string>
  rasterize(input: RasterizeInput): Promise<AssetResult>
  applyFilter(input: FilterInput): Promise<AssetResult>
  previewChannel(input: ChannelInput): Promise<AssetResult>
  applyMask(input: MaskInput): Promise<AssetResult>
  combineMasks(input: MaskCombineInput): Promise<AssetResult>
  refineMask(input: MaskRefinementInput): Promise<AssetResult>
  
  blurMask?(input: MaskBlurInput): Promise<AssetResult>
  
  sharpenMask?(input: MaskSharpenInput): Promise<AssetResult>
  
  localWarp?(input: LocalWarpInput): Promise<AssetResult>
  /**

```

来源：`src/processor/image-processor.ts:68`

### `JpegSegment`

```ts
export interface JpegSegment {
  readonly marker: string
  readonly code: string
  readonly offset: number
  readonly length: number
  readonly description?: string
}
```

来源：`src/processor/image-metadata-types.ts:36`

### `LiquifyInput`

```ts
export interface LiquifyInput {
  readonly source: ProcessorSource
  readonly parameters: Readonly<Record<string, unknown>>
}
```

来源：`src/processor/types.ts:148`

### `LocalWarpInput`

```ts
export interface LocalWarpInput {
  readonly source: ProcessorSource
  
  readonly mask?: ProcessorSource
  readonly grid: LocalWarpProcessorGrid
  
  readonly boundaryMode?: 'clamp'
}
```

来源：`src/processor/local-warp-types.ts:28`

### `LocalWarpProcessorGrid`

```ts
export interface LocalWarpProcessorGrid {
  readonly columns: number
  readonly rows: number
  readonly points: readonly LocalWarpProcessorPoint[]
}
```

规则网格几何（与 Rust `local_warp::WarpGrid` 的 JSON 字段一一对应）。

来源：`src/processor/local-warp-types.ts:22`

### `LocalWarpProcessorPoint`

```ts
export interface LocalWarpProcessorPoint {
  readonly column: number
  readonly row: number
  readonly sourceX: number
  readonly sourceY: number
  readonly currentX: number
  readonly currentY: number
}
```

单个网格控制点：源坐标 + 当前（拖拽后）坐标，均为源资产像素坐标。

来源：`src/processor/local-warp-types.ts:12`

### `MaskCombineInput`

```ts
export interface MaskCombineInput {
  
  readonly base: ProcessorSource
  readonly other: ProcessorSource
  readonly operation: MaskCombineOperation
}
```

来源：`src/processor/types.ts:63`

### `MaskCombineOperation`

```ts
export type MaskCombineOperation = 'replace' | 'intersect' | 'union' | 'subtract'
```

掩码集合运算（MASK-03）：掩码×掩码 → 掩码。

来源：`src/processor/types.ts:61`

### `MaskInput`

```ts
export interface MaskInput {
  readonly source: ProcessorSource
  readonly mask: ProcessorSource
  readonly mode: 'alpha' | 'luminance' | 'vector'
  readonly inverted: boolean
}
```

来源：`src/processor/types.ts:70`

### `MaskRefinementInput`

```ts
export interface MaskRefinementInput {
  readonly source: ProcessorSource
  readonly refinement: MaskRefinement
}
```

来源：`src/processor/types.ts:77`

### `PngMetadataChunk`

```ts
export interface PngMetadataChunk {
  readonly type: string
  readonly length: number
  readonly offset: number
  readonly crc: number
  readonly valid: boolean
  readonly safeToCopy: boolean
  readonly critical: boolean
}
```

来源：`src/processor/png-metadata-types.ts:8`

### `PngMetadataError`

```ts
export interface PngMetadataError {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
    readonly chunk?: string
  }
}
```

来源：`src/processor/png-metadata-types.ts:76`

### `PngMetadataExif`

```ts
export interface PngMetadataExif {
  readonly length: number
}
```

来源：`src/processor/png-metadata-types.ts:40`

### `PngMetadataIccp`

```ts
export interface PngMetadataIccp {
  readonly name: string
  readonly length: number
  readonly hash: string
}
```

来源：`src/processor/png-metadata-types.ts:34`

### `PngMetadataInput`

```ts
export interface PngMetadataInput {
  readonly source: ProcessorSource
}
```

E5-PNGMETA-01：Rust `png_metadata` 的结构化 JSON 镜像（只读展示用）。

来源：`src/processor/png-metadata-types.ts:4`

### `PngMetadataPhys`

```ts
export interface PngMetadataPhys {
  readonly x: number
  readonly y: number
  readonly unit: number
}
```

来源：`src/processor/png-metadata-types.ts:24`

### `PngMetadataResult`

```ts
export type PngMetadataResult = PngMetadataSuccess | PngMetadataError
```

来源：`src/processor/png-metadata-types.ts:85`

### `PngMetadataSrgb`

```ts
export interface PngMetadataSrgb {
  readonly intent: number
}
```

来源：`src/processor/png-metadata-types.ts:30`

### `PngMetadataSuccess`

```ts
export interface PngMetadataSuccess {
  readonly ok: true
  readonly width: number
  readonly height: number
  
  readonly bitDepth: number
  
  readonly colorType: number
  readonly colorTypeName: string
  readonly chunks: readonly PngMetadataChunk[]
  readonly text: readonly PngMetadataText[]
  readonly gamma?: number | null
  readonly chromaticities?: Readonly<Record<string, number>> | null
  readonly srgb?: PngMetadataSrgb | null
  readonly phys?: PngMetadataPhys | null
  readonly time?: PngMetadataTime | null
  readonly iccp?: PngMetadataIccp | null
  readonly exif?: PngMetadataExif | null
  readonly background?: unknown
  readonly unknownChunks: readonly PngMetadataChunk[]
  readonly crcValid: boolean
}
```

来源：`src/processor/png-metadata-types.ts:53`

### `PngMetadataText`

```ts
export interface PngMetadataText {
  readonly keyword: string
  readonly text: string
  readonly chunkType: string
}
```

来源：`src/processor/png-metadata-types.ts:18`

### `PngMetadataTextEdit`

```ts
export interface PngMetadataTextEdit {
  readonly op: 'set' | 'remove'
  readonly keyword: string
  readonly text?: string
}
```

E5-METADATA-04：PNG 元数据编辑写回（tEXt/gAMA/pHYs）。

来源：`src/processor/png-metadata-write-types.ts:4`

### `PngMetadataTime`

```ts
export interface PngMetadataTime {
  readonly year: number
  readonly month: number
  readonly day: number
  readonly hour: number
  readonly minute: number
  readonly second: number
}
```

来源：`src/processor/png-metadata-types.ts:44`

### `PngMetadataWriteError`

```ts
export interface PngMetadataWriteError {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
  }
}
```

来源：`src/processor/png-metadata-write-types.ts:31`

### `PngMetadataWriteInput`

```ts
export interface PngMetadataWriteInput {
  readonly source: ProcessorSource
  readonly edits: PngMetadataWriteSpec
}
```

来源：`src/processor/png-metadata-write-types.ts:20`

### `PngMetadataWriteResult`

```ts
export type PngMetadataWriteResult = PngMetadataWriteSuccess | PngMetadataWriteError
```

来源：`src/processor/png-metadata-write-types.ts:39`

### `PngMetadataWriteSpec`

```ts
export interface PngMetadataWriteSpec {
  readonly text?: readonly PngMetadataTextEdit[]
  readonly gamma?: number
  readonly phys?: {
    readonly x: number
    readonly y: number
    readonly unit: 0 | 1
  }
}
```

来源：`src/processor/png-metadata-write-types.ts:10`

### `PngMetadataWriteSuccess`

```ts
export interface PngMetadataWriteSuccess {
  readonly ok: true
  readonly blob: Blob
  readonly changed: boolean
}
```

来源：`src/processor/png-metadata-write-types.ts:25`

### `ProcessorCapability`

```ts
export type ProcessorCapability =
  | 'rasterize'
  | 'filter'
  | 'channel'
  | 'mask'
  | 'mask-combine'
  | 'mask-refine'
  | 'selection-mask'
  | 'selection-combine'
  | 'selection-refine'
  | 'liquify'
  | 'brush'
  | 'remove-background'
  | 'solid-key'
  | 'decontaminate-color'
  | 'guided-matting'
  | 'mask-blur'
  | 'mask-sharpen'
  | 'png-trim'
  | 'png-metadata'
  
  | 'png16-decode'
  
  | 'gif-export'
  
  | 'render-document'
  | 'image-metadata'
  | 'png-metadata-write'
  | 'apng-info'
  | 'apng-frames'
  | 'apng-trim'
  | 'apng-align'
  | 'apng-export'
  | 'apng-encode'

```

来源：`src/processor/types.ts:217`

### `ProcessorErrorCode`

```ts
export type ProcessorErrorCode = (typeof PROCESSOR_ERROR_CODES)[number]
```

来源：`src/processor/error-codes.ts:34`

### `ProcessorFailureInjectionOptions`

```ts
export interface ProcessorFailureInjectionOptions {
  
  readonly isEnabled?: () => boolean
}
```

来源：`src/processor/processor-failure-injection.ts:57`

### `ProcessorFailureInjectionStatus`

```ts
export interface ProcessorFailureInjectionStatus {
  readonly enabled: boolean
  readonly armed: boolean
  readonly rule: ProcessorInjectionRule | null
  readonly remaining: number
  readonly firedCount: number
}
```

来源：`src/processor/processor-failure-injection.ts:42`

### `ProcessorFailureInjector`

```ts
export interface ProcessorFailureInjector {
  plan(kind?: ProcessorJobKind, capability?: ProcessorCapability): ProcessorInjectionPlan | undefined
}
```

注入缝：处理器唯一依赖的抽象。由调用方提供实现，库不提供默认实现。

来源：`src/processor/processor-failure-injection.ts:53`

### `ProcessorInjectionPlan`

```ts
export interface ProcessorInjectionPlan {
  readonly delayMs?: number
  readonly error?: Error
}
```

来源：`src/processor/processor-failure-injection.ts:37`

### `ProcessorInjectionRule`

```ts
export interface ProcessorInjectionRule {
  
  readonly kind?: ProcessorJobKind
  
  readonly capability?: ProcessorCapability
  
  readonly afterJobs?: number
  
  readonly delayMs?: number
  
  readonly error?: Error
}
```

来源：`src/processor/processor-failure-injection.ts:24`

### `ProcessorJobKind`

```ts
export type ProcessorJobKind = ProcessorOperation['kind'] | 'export'
```

可被注入的作业类型：所有 Processor 操作，外加导出。

来源：`src/processor/processor-failure-injection.ts:22`

### `ProcessorOperation`

```ts
export type ProcessorOperation =
  | { readonly kind: 'rasterize'; readonly input: RasterizeInput }
  | { readonly kind: 'filter'; readonly input: FilterInput }
  | { readonly kind: 'channel'; readonly input: ChannelInput }
  | { readonly kind: 'mask'; readonly input: MaskInput }
  | { readonly kind: 'mask-combine'; readonly input: MaskCombineInput }
  | { readonly kind: 'mask-refine'; readonly input: MaskRefinementInput }
  | { readonly kind: 'selection-mask'; readonly input: SelectionMaskInput }
  | { readonly kind: 'selection-combine'; readonly input: SelectionCombineInput }
  | { readonly kind: 'selection-refine'; readonly input: SelectionRefineInput }
  | { readonly kind: 'liquify'; readonly input: LiquifyInput }
  | { readonly kind: 'brush'; readonly input: BrushInput }
  | { readonly kind: 'remove-background'; readonly input: CutoutInput }
  | { readonly kind: 'solid-key'; readonly input: SolidKeyInput }
  | { readonly kind: 'decontaminate-color'; readonly input: DecontaminateColorInput }
  | { readonly kind: 'guided-matting'; readonly input: GuidedMattingInput }
  | { readonly kind: 'mask-blur'; readonly input: MaskBlurInput }
  | { readonly kind: 'png-trim'; readonly input: TrimPngInput }
  | { readonly kind: 'png-metadata'; readonly input: PngMetadataInput }
  | { readonly kind: 'image-metadata'; readonly input: ImageMetadataInput }
  | { readonly kind: 'png-metadata-write'; readonly input: PngMetadataWriteInput }
  | { readonly kind: 'apng-info'; readonly input: ApngInfoInput }
  | { readonly kind: 'apng-frames'; readonly input: ApngFramesInput }
  | { readonly kind: 'apng-trim'; readonly input: ApngTrimInput }
  | { readonly kind: 'apng-align'; readonly input: ApngAlignInput }
  | { readonly kind: 'apng-export'; readonly input: ApngExportInput }
  | { readonly kind: 'apng-encode'; readonly input: ApngEncodeInput }
  | { readonly kind: 'apng-encode-begin'; readonly input: ApngEncodeBeginInput }
  | { readonly kind: 'apng-encode-add-frame'; readonly input: ApngEncodeAddFrameInput }
  | { readonly kind: 'apng-encode-finish'; readonly input: ApngEncodeSessionInput }
  | { readonly kind: 'apng-encode-cancel'; readonly input: ApngEncodeSessionInput }
  | { readonly kind: 'mask-sharpen'; readonly input: MaskSharpenInput }
  | { readonly kind: 'local-warp'; readonly input: LocalWarpInput }
  | { readonly kind: 'texture-composite'; readonly input: TextureCompositeInput }
```

来源：`src/processor/types.ts:256`

### `ProcessorResultPatchOptions`

```ts
export interface ProcessorResultPatchOptions {
  readonly assetId?: string
  readonly clearLayerMask?: boolean
}
```

来源：`src/processor/processor-result.ts:5`

### `ProcessorSource`

```ts
export interface ProcessorSource {
  readonly assetId?: string
  readonly blob: Blob
  readonly width: number
  readonly height: number
  readonly mimeType: string
}
```

A browser/WASM-neutral reference to pixels owned by the host.

来源：`src/processor/types.ts:17`

### `RasterizeInput`

```ts
export interface RasterizeInput {
  readonly source: ProcessorSource
  readonly width?: number
  readonly height?: number
  readonly metadata?: Readonly<Record<string, unknown>>
}
```

来源：`src/processor/types.ts:35`

### `RasterizeInputOptions`

```ts
export interface RasterizeInputOptions {
  
  readonly mimeType?: string
  
  readonly width?: number
  readonly height?: number
}
```

来源：`src/processor/raster-input.ts:82`

### `RasterizeToPng`

```ts
export type RasterizeToPng = (bytes: Uint8Array, options: RasterizeInputOptions) => Promise<Uint8Array | undefined>
```

来源：`src/processor/raster-input.ts:90`

### `RustLocalWarpCapabilities`

```ts
export interface RustLocalWarpCapabilities {
  readonly algorithm: string
  readonly algorithmVersion: number
  readonly protocolVersion: number
  readonly maxColumns: number
  readonly maxRows: number
  readonly maxDimension: number
  readonly boundaryModes: readonly string[]
  readonly errorCodes: readonly string[]
}
```

Rust 侧报告的能力描述（`local_warp_capabilities` 的 JSON）。

命名带 `Rust` 前缀以区别于 WARP-01 的 `LocalWarpCapabilities`（那是 Core 契约里
声明"本次变形用到了哪些能力标识"的类型），两者语义不同，不可混用。

来源：`src/processor/local-warp-types.ts:48`

### `RustTextureCapabilities`

```ts
export interface RustTextureCapabilities {
  readonly algorithm: string
  readonly algorithmVersion: number
  readonly protocolVersion: number
  readonly maxDimension: number
  readonly projections: readonly string[]
  readonly blendModes: readonly string[]
  readonly errorCodes: readonly string[]
}
```

Rust `texture_capabilities` 的响应。

来源：`src/processor/texture-types.ts:46`

### `RustWasmAsset`

```ts
export interface RustWasmAsset {
  readonly assetId?: string
  readonly bytes: Uint8Array
  readonly width: number
  readonly height: number
  readonly mimeType: string
  readonly metadata?: Readonly<Record<string, unknown>>
}
```

来源：`src/processor/rust-wasm-backend.ts:23`

### `RustWasmProcessorBackend`

```ts
export interface RustWasmProcessorBackend {
  readonly version: string
  readonly capabilities: ReadonlySet<ProcessorCapability>
  initialize?(): Promise<void>
  process(operation: ProcessorOperation): Promise<AssetResult>
  export(input: ExportInput): Promise<Blob>
  
  packProject?(requestJson: string): Promise<Uint8Array>
  
  unpackProject?(bytes: Uint8Array): Promise<string>
  
  decodePng16?(source: Uint8Array): Promise<string>
  
  exportGif?(requestJson: string): Promise<string>
  
  renderDocument?(requestJson: string): Promise<string>
  dispose?(): Promise<void>
  cancelPending?(reason?: string): void
}
```

来源：`src/processor/types.ts:291`

### `RustWasmProcessorBackendOptions`

```ts
export interface RustWasmProcessorBackendOptions {
  readonly processCapabilities?: readonly Exclude<ProcessorCapability, 'export'>[]
}
```

来源：`src/processor/rust-wasm-backend.ts:32`

### `RustWasmProcessorHost`

```ts
export interface RustWasmProcessorHost {
  readonly version: string
  export?(options: unknown, source: Uint8Array): Promise<Uint8Array>
  process?(operation: ProcessorOperation, source: Uint8Array, mask?: Uint8Array, originalSource?: Uint8Array): Promise<RustWasmAsset>
}
```

The small host-facing portion of the WASM facade used by the processor.

The current facade exposes export already. `process` is deliberately
optional: until the Rust ABI provides a pixel-operation endpoint, those
capabilities must not be advertised to Editor Runtime.

来源：`src/processor/rust-wasm-backend.ts:17`

### `RustWasmProcessorOptions`

```ts
export interface RustWasmProcessorOptions {
  
  readonly wasmUrl?: string | URL
  
  readonly jsUrl?: string | URL
}
```

Rus/WASM 处理器的加载参数。

## `wasmUrl` 为什么必须可配

早先实现硬编码 `new URL('/rust_wasm_processor_bg.wasm', origin)`，即放在站点根路径。
这要求 Host 把 16.7MB 的产物放进 `public/`——而 `public/` **不经过 Next 的
`assetPrefix`**，生产环境无法跟随 `.next/` 上传到 CDN。

传入 `wasmUrl` 后，Host 可以把产物放进 `_next/static/`（自动带 CDN 前缀），
或用任意 CDN 地址。

来源：`src/processor/rust-wasm/processor.ts:29`

### `SelectionCombineInput`

```ts
export interface SelectionCombineInput {
  readonly base: ProcessorSource
  readonly other: ProcessorSource
  readonly operation: SelectionOperation
}
```

选区布尔（SEL-WASM-01，additive）：复用 Rust `selection-combine` 的两个载荷槽位
（`base` = 基准覆盖度、`other` = 新输入覆盖度；输出恒为不透明灰度覆盖度 PNG）。

`operation` 直接用冻结契约的四种选区运算（`add` 在 Rust 侧映射到 `union` 的 max 语义），
因此 TS 生产路径不再调用 `combineSelectionRasters`（纯 TS naive 实现只用于对拍/测试）。

来源：`src/processor/types.ts:131`

### `SelectionMaskInput`

```ts
export interface SelectionMaskInput {
  readonly source: ProcessorSource
  readonly selection: SelectionDefinition
  readonly mode: 'alpha' | 'luminance'
  readonly inverted: boolean
}
```

来源：`src/processor/types.ts:117`

### `SelectionRefineInput`

```ts
export interface SelectionRefineInput {
  readonly source: ProcessorSource
  readonly expandPx: number
  readonly featherPx: number
}
```

选区细化（SEL-WASM-01，additive）：复用 Rust `selection-refine`
（冻结顺序：先形态学后羽化；负 `expandPx` = 收边）。参数按源像素传入，
取整/夹取口径由 Rust 按冻结契约执行（有符号半径：先 |x| 四舍五入再恢复符号）。

来源：`src/processor/types.ts:142`

### `TextureCompositeInput`

```ts
export interface TextureCompositeInput {
  
  readonly source: ProcessorSource
  
  readonly texture: ProcessorSource
  
  readonly textureSize: { readonly width: number; readonly height: number }
  readonly geometry: TextureGeometryProcessor
  
  readonly mask?: ProcessorSource
  
  readonly opacity: number
  readonly blendMode: 'normal' | 'multiply'
}
```

来源：`src/processor/texture-types.ts:30`

### `TextureGeometryProcessor`

```ts
export type TextureGeometryProcessor =
  | { readonly mode: 'plane'; readonly plane: TexturePlaneProcessor }
  | { readonly mode: 'quad'; readonly quad: TextureQuadProcessor }
```

与 Rust `TextureGeometry` 的 JSON 形状一致（`mode` 判别字段）。

来源：`src/processor/texture-types.ts:26`

### `TexturePlaneProcessor`

```ts
export interface TexturePlaneProcessor {
  readonly offset: { readonly x: number; readonly y: number }
  readonly scale: { readonly x: number; readonly y: number }
  readonly rotation: number
}
```

平面贴图参数（目标空间）。

来源：`src/processor/texture-types.ts:11`

### `TextureQuadProcessor`

```ts
export interface TextureQuadProcessor {
  readonly topLeft: { readonly x: number; readonly y: number }
  readonly topRight: { readonly x: number; readonly y: number }
  readonly bottomRight: { readonly x: number; readonly y: number }
  readonly bottomLeft: { readonly x: number; readonly y: number }
}
```

四角透视参数（顺序：左上 → 右上 → 右下 → 左下）。

来源：`src/processor/texture-types.ts:18`

### `TrimPngBounds`

```ts
export interface TrimPngBounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}
```

E5-PNGTRIM-01：按 Alpha 透明边界裁切 PNG。

来源：`src/processor/types.ts:83`

### `TrimPngInput`

```ts
export interface TrimPngInput {
  readonly source: ProcessorSource
  
  readonly threshold?: number
  
  readonly padding?: number
}
```

来源：`src/processor/types.ts:90`

### `TrimPngMetadata`

```ts
export interface TrimPngMetadata {
  readonly bounds: TrimPngBounds
  readonly original: { readonly width: number; readonly height: number }
  readonly empty: boolean
}
```

来源：`src/processor/types.ts:98`
