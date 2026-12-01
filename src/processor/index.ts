export { ImageProcessorError, RustWasmImageProcessor } from './image-processor.js'
export {
  PROCESSOR_ERROR_CODES,
  ProcessorBoundaryError,
  classifyProcessorError,
  describeErrorChain,
  processorErrorKey,
} from './error-codes.js'
export type { ClassifiedProcessorError, ProcessorErrorCode } from './error-codes.js'
export {
  ProcessorFailureInjection,
  type ProcessorFailureInjectionOptions,
  type ProcessorFailureInjectionStatus,
  type ProcessorFailureInjector,
  type ProcessorInjectionPlan,
  type ProcessorInjectionRule,
  type ProcessorJobKind,
} from './processor-failure-injection.js'
export { normalizeGuidedMattingRoi, validateGuidedMattingInput } from './guided-matting.js'
export {
  defaultRasterizer,
  ensureRasterPng,
  isPngBytes,
  rasterBytes,
  RASTER_CACHE_MAX_ENTRIES,
  RASTER_CACHE_MAX_PAYLOAD_BYTES,
  resolveBrowserRasterizer,
  type RasterizeInputOptions,
  type RasterizeToPng,
} from './raster-input.js'
export { createProcessorAssetPatches, createProcessorDocumentAsset, createProcessorResultPatches, type ProcessorResultPatchOptions } from './processor-result.js'
export {
  createRustWasmProcessorBackend,
  type RustWasmAsset,
  type RustWasmProcessorBackendOptions,
  type RustWasmProcessorHost,
} from './rust-wasm-backend.js'
export type { ImageProcessor } from './image-processor.js'
export type {
  AssetResult,
  ImageChannel,
  BrushInput,
  CutoutInput,
  ExportInput,
  FilterInput,
  LiquifyInput,
  MaskCombineInput,
  MaskCombineOperation,
  MaskInput,
  MaskRefinementInput,
  RustWasmProcessorBackend,
  ProcessorCapability,
  ProcessorOperation,
  ProcessorSource,
  RasterizeInput,
  SelectionMaskInput,
  SelectionCombineInput,
  SelectionRefineInput,
  GuidedMattingInput,
  GuidedMattingPrompt,
  GuidedMattingRoi,
  TrimPngInput,
  TrimPngBounds,
  TrimPngMetadata,
} from './types.js'
export type {
  PngMetadataInput,
  PngMetadataChunk,
  PngMetadataText,
  PngMetadataPhys,
  PngMetadataSrgb,
  PngMetadataIccp,
  PngMetadataExif,
  PngMetadataTime,
  PngMetadataSuccess,
  PngMetadataError,
  PngMetadataResult,
} from './png-metadata-types.js'
export type {
  ImageMetadataInput,
  ImageMetadataDiagnostic,
  ExifField,
  ExifData,
  JpegSegment,
  ImageMetadataSuccess,
  ImageMetadataError,
  ImageMetadataResult,
} from './image-metadata-types.js'
export type {
  PngMetadataTextEdit,
  PngMetadataWriteSpec,
  PngMetadataWriteInput,
  PngMetadataWriteSuccess,
  PngMetadataWriteError,
  PngMetadataWriteResult,
} from './png-metadata-write-types.js'
export type {
  ApngInfoInput,
  ApngFrame,
  ApngInfoSuccess,
  ApngInfoError,
  ApngInfoResult,
} from './apng-types.js'
export type {
  ApngFramesInput,
  ApngDecodedFrame,
  ApngCanvasSize,
  ApngFramesSuccess,
  ApngFramesError,
  ApngFramesResult,
} from './apng-frame-types.js'
export type {
  ApngAlignOptions,
  ApngAlignMode,
  ApngAlignTarget,
  ApngAlignInput,
  ApngAlignPoint,
  ApngAlignCanvas,
  ApngAlignFrameInfo,
  ApngAlignSuccess,
  ApngAlignError,
  ApngAlignResult,
} from './apng-align-types.js'
export type {
  ApngTrimOptions,
  ApngTrimInput,
  ApngTrimCanvas,
  ApngTrimFrameInfo,
  ApngTrimSuccess,
  ApngTrimError,
  ApngTrimResult,
} from './apng-trim-types.js'
export type {
  ApngExportInput,
  ApngExportCanvas,
  ApngExportSuccess,
  ApngExportError,
  ApngExportResult,
} from './apng-export-types.js'
export type {
  ApngEncodeCanvas,
  ApngEncodeFrame,
  ApngEncodeInput,
  ApngEncodeSuccess,
  ApngEncodeError,
  ApngEncodeResult,
} from './apng-encode-types.js'
export type {
  ApngEncodeBeginInput,
  ApngEncodeAddFrameInput,
  ApngEncodeSessionInput,
  ApngEncodeBeginSuccess,
  ApngEncodeAddSuccess,
  ApngEncodeFinishSuccess,
  ApngEncodeCancelSuccess,
  ApngEncodeBeginResult,
  ApngEncodeAddResult,
  ApngEncodeFinishResult,
  ApngEncodeCancelResult,
  ApngStreamError,
} from './apng-stream-types.js'
export { apngFrameDataUrl } from './apng-frame-types.js'
export type {
  LocalWarpInput,
  LocalWarpProcessorGrid,
  LocalWarpProcessorPoint,
  RustLocalWarpCapabilities,
} from './local-warp-types.js'
export type {
  RustTextureCapabilities,
  TextureCompositeInput,
  TextureGeometryProcessor,
  TexturePlaneProcessor,
  TextureQuadProcessor,
} from './texture-types.js'

/**
 * Rust/WASM 处理器的完整实现（含 WASM 加载与操作映射）。
 *
 * 需要的理由：`createRustWasmProcessorBackend` 只接受 Host 提供的 ABI 实现，
 * 而把 `ProcessorOperation` 映射到具体 WASM 导出（`png_metadata`、`local_warp`、
 * `texture_compose` 等）有数百行逻辑，Host 不该各自重写一遍。
 *
 * ```ts
 * const processor = createRustWasmProcessor({ wasmUrl: '/_next/static/rust-wasm/...' })
 * ```
 */
export {
  createRustWasmProcessor,
  createRustWasmProcessingBackend,
  inspectPngWithRust,
  type RustWasmProcessorOptions,
} from './rust-wasm/processor.js'
