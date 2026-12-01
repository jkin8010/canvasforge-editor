import type { PngMetadataInput } from './png-metadata-types.js'
import type { ImageMetadataInput } from './image-metadata-types.js'
import type { PngMetadataWriteInput } from './png-metadata-write-types.js'
import type { ApngInfoInput } from './apng-types.js'
import type { ApngFramesInput } from './apng-frame-types.js'
import type { ApngTrimInput } from './apng-trim-types.js'
import type { ApngAlignInput } from './apng-align-types.js'
import type { ApngExportInput } from './apng-export-types.js'
import type { ApngEncodeInput } from './apng-encode-types.js'
import type { ApngEncodeAddFrameInput, ApngEncodeBeginInput, ApngEncodeSessionInput } from './apng-stream-types.js'
import type { SelectionDefinition, SelectionOperation } from '../core/selection/selection-types.js'
import type { MaskRefinement } from '../core/document/mask-types.js'
import type { LocalWarpInput } from './local-warp-types.js'
import type { TextureCompositeInput } from './texture-types.js'

/** A browser/WASM-neutral reference to pixels owned by the host. */
export interface ProcessorSource {
  readonly assetId?: string
  readonly blob: Blob
  readonly width: number
  readonly height: number
  readonly mimeType: string
}

export interface AssetResult {
  readonly assetId: string
  readonly blob: Blob
  readonly width: number
  readonly height: number
  readonly mimeType: string
  readonly sourceOperation?: string
  readonly metadata?: Readonly<Record<string, unknown>>
}

export interface RasterizeInput {
  readonly source: ProcessorSource
  readonly width?: number
  readonly height?: number
  readonly metadata?: Readonly<Record<string, unknown>>
}

export interface FilterInput {
  readonly source: ProcessorSource
  readonly filter: string
  readonly parameters?: Readonly<Record<string, unknown>>
}

export type ImageChannel = 'red' | 'green' | 'blue' | 'alpha'

export interface ChannelInput {
  readonly source: ProcessorSource
  readonly channel: ImageChannel
  /**
   * 多选通道（MASK-03，additive）。给出时处理器按所选通道的**算术平均**取覆盖度，
   * 输出恒为不透明灰度（规范遮罩）；`channel` 仍用于单选，两者都不改变既有请求。
   */
  readonly channels?: readonly ImageChannel[]
}

/** 掩码集合运算（MASK-03）：掩码×掩码 → 掩码。 */
export type MaskCombineOperation = 'replace' | 'intersect' | 'union' | 'subtract'

export interface MaskCombineInput {
  /** 基准掩码；`other` 按 `operation` 作用于它。 */
  readonly base: ProcessorSource
  readonly other: ProcessorSource
  readonly operation: MaskCombineOperation
}

export interface MaskInput {
  readonly source: ProcessorSource
  readonly mask: ProcessorSource
  readonly mode: 'alpha' | 'luminance' | 'vector'
  readonly inverted: boolean
}

export interface MaskRefinementInput {
  readonly source: ProcessorSource
  readonly refinement: MaskRefinement
}

/** E5-PNGTRIM-01：按 Alpha 透明边界裁切 PNG。 */
export interface TrimPngBounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface TrimPngInput {
  readonly source: ProcessorSource
  /** alpha > threshold 视为内容；0–255。 */
  readonly threshold?: number
  /** 向四周扩展的 padding（0–256）。 */
  readonly padding?: number
}

export interface TrimPngMetadata {
  readonly bounds: TrimPngBounds
  readonly original: { readonly width: number; readonly height: number }
  readonly empty: boolean
}

/** CUT-07-MASKFILTER-01：掩版模糊（参数由 `mask-filter-parameters.ts` 夹取）。 */
export interface MaskBlurInput {
  readonly source: ProcessorSource
  readonly radiusPx: number
}

/** CUT-07-MASKFILTER-01：掩版锐化（unsharp mask）。 */
export interface MaskSharpenInput {
  readonly source: ProcessorSource
  readonly amount: number
  readonly radiusPx: number
}

export interface SelectionMaskInput {
  readonly source: ProcessorSource
  readonly selection: SelectionDefinition
  readonly mode: 'alpha' | 'luminance'
  readonly inverted: boolean
}

/**
 * 选区布尔（SEL-WASM-01，additive）：复用 Rust `selection-combine` 的两个载荷槽位
 * （`base` = 基准覆盖度、`other` = 新输入覆盖度；输出恒为不透明灰度覆盖度 PNG）。
 *
 * `operation` 直接用冻结契约的四种选区运算（`add` 在 Rust 侧映射到 `union` 的 max 语义），
 * 因此 TS 生产路径不再调用 `combineSelectionRasters`（纯 TS naive 实现只用于对拍/测试）。
 */
export interface SelectionCombineInput {
  readonly base: ProcessorSource
  readonly other: ProcessorSource
  readonly operation: SelectionOperation
}

/**
 * 选区细化（SEL-WASM-01，additive）：复用 Rust `selection-refine`
 * （冻结顺序：先形态学后羽化；负 `expandPx` = 收边）。参数按源像素传入，
 * 取整/夹取口径由 Rust 按冻结契约执行（有符号半径：先 |x| 四舍五入再恢复符号）。
 */
export interface SelectionRefineInput {
  readonly source: ProcessorSource
  readonly expandPx: number
  readonly featherPx: number
}

export interface LiquifyInput {
  readonly source: ProcessorSource
  readonly parameters: Readonly<Record<string, unknown>>
}

export interface BrushInput {
  readonly source: ProcessorSource
  readonly originalSource?: ProcessorSource
  readonly strokes: readonly BrushStroke[]
  readonly mode: 'paint' | 'erase' | 'restore' | 'refine'
}

export interface BrushStroke {
  readonly x: number
  readonly y: number
  readonly radius: number
  readonly opacity?: number
  readonly hardness?: number
  /** Pointer pressure supplied by pen/touch hardware, normalized to 0..1. */
  readonly pressure?: number
}

export interface CutoutInput {
  readonly source: ProcessorSource
  readonly parameters?: Readonly<Record<string, unknown>>
}

export interface SolidKeyInput {
  readonly source: ProcessorSource
  readonly backgroundColor: string
  readonly threshold: number
  readonly softness: number
}

export interface DecontaminateColorInput {
  readonly source: ProcessorSource
  readonly mask: ProcessorSource
  readonly backgroundColor: string
  readonly strength: number
}

export interface GuidedMattingRoi {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type GuidedMattingPrompt =
  | { readonly kind: 'foreground' | 'background'; readonly geometry: { readonly kind: 'point'; readonly x: number; readonly y: number } }
  | { readonly kind: 'foreground' | 'background'; readonly geometry: { readonly kind: 'stroke'; readonly points: readonly { readonly x: number; readonly y: number }[] } }
  | { readonly kind: 'foreground' | 'background'; readonly geometry: { readonly kind: 'rect'; readonly x: number; readonly y: number; readonly width: number; readonly height: number } }

export interface GuidedMattingInput {
  readonly source: ProcessorSource
  readonly mask?: ProcessorSource
  readonly roi: GuidedMattingRoi
  readonly prompts: readonly GuidedMattingPrompt[]
  readonly mode?: 'trimap' | 'matte'
  /** Radius, in source pixels, used to build the unknown edge band around an initial mask. */
  readonly unknownBandRadius?: number
}

export interface ExportInput {
  readonly source: ProcessorSource
  readonly format: 'image/png' | 'image/jpeg' | 'image/webp'
  readonly quality?: number
}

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
  /** E6.2b：16 位 PNG 解码（返回结构化 JSON）。 */
  | 'png16-decode'
  /** M8：动图导出 GIF。 */
  | 'gif-export'
  /** M11：文档渲染渲染为 PNG（与 MCP 同一实现）。 */
  | 'render-document'
  | 'image-metadata'
  | 'png-metadata-write'
  | 'apng-info'
  | 'apng-frames'
  | 'apng-trim'
  | 'apng-align'
  | 'apng-export'
  | 'apng-encode'
  | 'apng-encode-stream'
  | 'local-warp'
  | 'texture-composite'
  | 'export'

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

export interface RustWasmProcessorBackend {
  readonly version: string
  readonly capabilities: ReadonlySet<ProcessorCapability>
  initialize?(): Promise<void>
  process(operation: ProcessorOperation): Promise<AssetResult>
  export(input: ExportInput): Promise<Blob>
  /** `.canvasforge` 打包；入参为 PackRequest 的 JSON 字符串。 */
  packProject?(requestJson: string): Promise<Uint8Array>
  /** `.canvasforge` 解包；返回结构化 JSON 文本。 */
  unpackProject?(bytes: Uint8Array): Promise<string>
  /** E6.2b：16 位 PNG 解码；返回 Rust 侧结构化 JSON，解析在调用方。 */
  decodePng16?(source: Uint8Array): Promise<string>
  /** M8：多帧 GIF 编码；入参是 GifRequest 的 JSON 字符串，返回结构化 JSON。 */
  exportGif?(requestJson: string): Promise<string>
  /** M11：文档渲染为 PNG；入参是 RenderRequestSpec 的 JSON 字符串。 */
  renderDocument?(requestJson: string): Promise<string>
  dispose?(): Promise<void>
  cancelPending?(reason?: string): void
}
