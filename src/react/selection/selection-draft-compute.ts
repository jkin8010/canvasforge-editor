import type { AssetResult, ImageProcessor, ProcessorSource } from '../../processor/index.js'
import type { SelectionOperation, SelectionRaster } from '../../core/selection/index.js'
import type { SelectionRefinementParams } from '../../core/selection/selection-refinement.js'
import {
  createCoverageFromPixels,
  decodeSelectionPixels,
  type SelectionPixelDecoder,
} from './selection-coverage-source.js'

/**
 * 选区 Draft 的**生产计算路径**（SEL-WASM-01）。
 *
 * 为什么单独一层：CUT-01C-2 的预览直接调用冻结契约里的纯 TS 实现
 * （`combineSelectionRasters` / `applySelectionRefinement`），在 0.6–4MP + 大半径下会
 * 冻结 UI（Lead 实测 960×640 r=64 约 18 s、2048² expand32+feather8 约 140 s）。
 * 这里把 combine / refine 都交给已优化 20–74× 的 Rust/WASM processor：
 *
 * - `combineSelection` → Rust `selection-combine`（base + other 两载荷，max/min/整数 subtract）；
 * - `refineSelection` → Rust `selection-refine`（冻结顺序：先形态学后羽化）。
 *
 * 语义与冻结契约逐值一致（Rust 侧有 TS↔WASM 对拍），但**本模块不调用**冻结契约的
 * TS 计算函数：它们只留给对拍/测试。参数归一化（取整、clamp）由 Rust 按契约执行，
 * 这里只透传原始数值。
 */

export interface SelectionComputeDeps {
  readonly processor: ImageProcessor
  /** 覆盖度 → 不透明灰度 PNG 载荷（浏览器 canvas；测试可注入）。 */
  readonly encodeCoverage: (raster: SelectionRaster) => Promise<ProcessorSource>
  /** processor 产物（不透明灰度 PNG）→ 覆盖度（浏览器解码；测试可注入）。 */
  readonly decodeCoverage: (result: AssetResult) => Promise<SelectionRaster>
}

export interface SelectionComputeInput {
  readonly base: SelectionRaster
  readonly incoming?: SelectionRaster
  readonly operation: SelectionOperation
  readonly refinement: SelectionRefinementParams
}

/**
 * 按当前 operation + refinement **从 base 重算**预览覆盖度（不累计）：
 * 1. 有 `incoming` 时先走 WASM boolean（`replace/add/subtract/intersect`）；
 * 2. 再走 WASM refinement（expand/feather 都为 0 时跳过，避免一次无谓往返）。
 *
 * `options.merged` 允许调用方复用"同一 base+incoming+operation 已算出的合并结果"，
 * 这样拖动 expand/feather 参数时只重跑 refinement（预览仍从 base 重算，不会变暗）。
 */
export async function computeSelectionCoverage(
  input: SelectionComputeInput,
  deps: SelectionComputeDeps,
  options: { readonly merged?: SelectionRaster; readonly mergedSource?: ProcessorSource } = {},
): Promise<SelectionRaster> {
  const merged = input.incoming && !options.merged
    ? await combineSelectionCoverage(
        { base: input.base, incoming: input.incoming, operation: input.operation },
        deps,
      )
    : (options.merged ?? input.base)
  return await refineSelectionCoverage(
    { source: merged, expandPx: input.refinement.expandPx, featherPx: input.refinement.featherPx },
    deps,
    { sourcePayload: options.mergedSource },
  )
}

/** 选区布尔（WASM `selection-combine`）：base ∘ operation(incoming)。 */
export async function combineSelectionCoverage(
  input: { readonly base: SelectionRaster; readonly incoming: SelectionRaster; readonly operation: SelectionOperation },
  deps: SelectionComputeDeps,
): Promise<SelectionRaster> {
  // 首次使用时惰性初始化 processor（各面板的既有约定；`initialize` 幂等）。
  await deps.processor.initialize()
  const [base, other] = await Promise.all([deps.encodeCoverage(input.base), deps.encodeCoverage(input.incoming)])
  const result = await deps.processor.combineSelection({ base, other, operation: input.operation })
  return await deps.decodeCoverage(result)
}

/** 选区细化（WASM `selection-refine`）：参数为 0/0 时直接返回输入（无往返）。 */
export async function refineSelectionCoverage(
  input: { readonly source: SelectionRaster; readonly expandPx: number; readonly featherPx: number },
  deps: SelectionComputeDeps,
  options: { readonly sourcePayload?: ProcessorSource } = {},
): Promise<SelectionRaster> {
  if (input.expandPx === 0 && input.featherPx === 0) return input.source
  await deps.processor.initialize()
  // 拖动 expand/feather 时可复用同一份已编码载荷：省掉每次重算的 PNG 编码。
  const source = options.sourcePayload ?? await deps.encodeCoverage(input.source)
  const result = await deps.processor.refineSelection({
    source,
    expandPx: input.expandPx,
    featherPx: input.featherPx,
  })
  return await deps.decodeCoverage(result)
}

/** 覆盖度 → 不透明灰度 RGBA8 PNG（浏览器 canvas 编码；测试注入可替代实现）。 */
export async function coverageToProcessorSource(raster: SelectionRaster): Promise<ProcessorSource> {
  const canvas = document.createElement('canvas')
  canvas.width = raster.width
  canvas.height = raster.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Selection coverage encoding requires a 2D canvas context')
  const image = context.createImageData(raster.width, raster.height)
  for (let index = 0; index < raster.coverage.length; index += 1) {
    const value = raster.coverage[index]!
    const offset = index * 4
    image.data[offset] = value
    image.data[offset + 1] = value
    image.data[offset + 2] = value
    image.data[offset + 3] = 255
  }
  context.putImageData(image, 0, 0)
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result)
      else reject(new Error('Selection coverage canvas could not be encoded as PNG'))
    }, 'image/png')
  })
  return { blob, width: raster.width, height: raster.height, mimeType: 'image/png' }
}

/** processor 产物（不透明灰度）→ 覆盖度；读回值必须与写入口径一致（亮度 = 灰度值）。 */
export async function selectionResultToCoverage(
  result: AssetResult,
  decode: SelectionPixelDecoder = decodeSelectionPixels,
): Promise<SelectionRaster> {
  const pixels = await decode(result.blob)
  return createCoverageFromPixels(pixels, { mode: 'luminance' })
}
