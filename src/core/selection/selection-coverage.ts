import type { SelectionOperation } from './selection-types.js'

/**
 * Selection coverage 契约（CUT-01A 冻结）。
 *
 * 覆盖度（coverage）统一为 **0–255 的整数**，与遮罩资产（不透明灰度 PNG / SVG）逐像素一一对应。
 * 不使用 0–1 浮点：这是 `mask-combine` Rust 侧（`experiments/rust-wasm-image-processor/rust-processor/src/lib.rs`
 * 的 `combine_two_masks`）与遮罩写回已经采用的编码，避免两套数值域在边界上互相取整。
 *
 * 数值规则（所有入口共用，不允许各调用点自行取整）：
 * - 越界：先四舍五入，再 clamp 到 [0, 255]（254.6 → 255；-3 → 0；300 → 255）；
 * - 非整数：四舍五入（.5 向上：127.5 → 128），与 Rust 侧 f32 → u8 的取整方向一致；
 * - 非有限值：`NaN` → 0，`+∞` → 255，`-∞` → 0（不抛错，保证像素流水线不因单个坏值中断）。
 */
export const SELECTION_COVERAGE_MIN = 0
export const SELECTION_COVERAGE_MAX = 255

/** 归一化一个覆盖度输入值：四舍五入后 clamp 到 [0, 255]。 */
export function clampSelectionCoverage(value: number): number {
  if (Number.isNaN(value)) return SELECTION_COVERAGE_MIN
  if (value === Number.POSITIVE_INFINITY) return SELECTION_COVERAGE_MAX
  if (value === Number.NEGATIVE_INFINITY) return SELECTION_COVERAGE_MIN
  const rounded = Math.round(value)
  if (rounded <= SELECTION_COVERAGE_MIN) return SELECTION_COVERAGE_MIN
  if (rounded >= SELECTION_COVERAGE_MAX) return SELECTION_COVERAGE_MAX
  return rounded
}

/**
 * 两个已归一化覆盖度的布尔运算结果（逐像素、0–255 整数、无中间浮点域）。
 *
 * | operation | 语义 | 公式 |
 * | --- | --- | --- |
 * | `replace` (New) | 用 B 替换 A | `B` |
 * | `add` | 并集/叠加（**取大**） | `max(A, B)` |
 * | `subtract` | 从 A 减 B | `round(A · (1 − B/255))` |
 * | `intersect` | 交集 | `min(A, B)` |
 *
 * 注意 `add` 用 `max` 而不是相加：软边（半透明）区域重复叠加时**不得变暗/变亮**，
 * `max` 幂等；朴素相加会把 128 的软边叠成 255（亮边），或在 alpha 合成语义下越叠越暗。
 *
 * `subtract` 采用与 Rust `mask-combine` 完全一致的整数公式
 * `floor((A · (255 − B) + 127) / 255)`（四舍五入），确保 JS 预览与 Rust 写回逐位一致。
 */
export function combineSelectionCoverage(
  operation: SelectionOperation,
  left: number,
  right: number,
): number {
  const a = clampSelectionCoverage(left)
  const b = clampSelectionCoverage(right)
  switch (operation) {
    case 'replace':
      return b
    case 'add':
      return Math.max(a, b)
    case 'subtract':
      return Math.floor((a * (SELECTION_COVERAGE_MAX - b) + 127) / SELECTION_COVERAGE_MAX)
    case 'intersect':
      return Math.min(a, b)
  }
}

/**
 * Selection coverage 栅格：**源资产像素空间**的 0–255 覆盖度。
 *
 * `coverage.length === width * height`，行主序（`y * width + x`），与遮罩资产一致；
 * 一像素一字节，不做颜色/alpha 通道打包（那是资产编码层的事）。
 */
export interface SelectionRaster {
  readonly width: number
  readonly height: number
  readonly coverage: Uint8Array
}

/** 校验栅格尺寸（正整数）与 buffer 长度；不合法直接抛错，避免下游静默半像素。 */
export function assertSelectionRasterSize(width: number, height: number): void {
  if (!Number.isInteger(width) || width <= 0) throw new RangeError('Selection raster width must be a positive integer')
  if (!Number.isInteger(height) || height <= 0) throw new RangeError('Selection raster height must be a positive integer')
}

/**
 * 创建栅格。`coverage` 缺省为全 0；传入的每个值都会走 `clampSelectionCoverage`，
 * 因此调用方可以安全传入浮点 / 越界数组（会被归一化，不做隐式取模或截断）。
 */
export function createSelectionRaster(
  width: number,
  height: number,
  coverage?: ArrayLike<number>,
): SelectionRaster {
  assertSelectionRasterSize(width, height)
  const size = width * height
  if (coverage === undefined) return { width, height, coverage: new Uint8Array(size) }
  if (coverage.length !== size) {
    throw new RangeError(`Selection coverage length ${coverage.length} does not match ${width}x${height}`)
  }
  const normalized = new Uint8Array(size)
  for (let index = 0; index < size; index += 1) normalized[index] = clampSelectionCoverage(coverage[index]!)
  return { width, height, coverage: normalized }
}

/**
 * 两个栅格的布尔运算。尺寸必须一致（不同尺寸不做隐式缩放：调用方应先栅格化到统一源像素空间）。
 * 纯函数：不修改任一输入。
 */
export function combineSelectionRasters(
  operation: SelectionOperation,
  left: SelectionRaster,
  right: SelectionRaster,
): SelectionRaster {
  if (left.width !== right.width || left.height !== right.height) {
    throw new RangeError('Selection rasters must have identical dimensions')
  }
  const size = left.width * left.height
  const coverage = new Uint8Array(size)
  for (let index = 0; index < size; index += 1) {
    coverage[index] = combineSelectionCoverage(operation, left.coverage[index]!, right.coverage[index]!)
  }
  return { width: left.width, height: left.height, coverage }
}

/**
 * 选择运算 → Rust `mask-combine` 运算名。`add` 在 Rust 侧叫 `union`（同一 `max` 语义）；
 * 该映射是跨语言契约，修改时必须同步 Rust 侧的 operation 匹配（见 lib.rs 的 `mask-combine`）。
 */
export type MaskCombineOperation = 'replace' | 'intersect' | 'union' | 'subtract'

export function selectionOperationToMaskCombine(operation: SelectionOperation): MaskCombineOperation {
  return operation === 'add' ? 'union' : operation
}
