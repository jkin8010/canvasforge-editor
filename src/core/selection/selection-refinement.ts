import {
  assertSelectionRasterSize,
  clampSelectionCoverage,
  type SelectionRaster,
} from './selection-coverage.js'

/**
 * Selection 重算契约（CUT-01A 冻结）。
 *
 * 三个概念**不能混**：
 * - **Anti-alias（抗锯齿）**：矢量/工具栅格化时由几何覆盖产生的边缘灰阶，是**一次性的**，
 *   由工具结果本身决定；它**不是**羽化参数，不被重算放大或重复叠加。
 * - **Expand / Contract（扩展/收缩）**：对**源资产像素**做的形态学（morphology）操作
 *   （Expand = 灰度膨胀 / `max`，Contract = 灰度腐蚀 / `min`），半径单位是**源图像素**，
 *   与文档缩放、DPR 无关。
 * - **Feather（羽化）**：对覆盖度做的显式模糊（本契约定义为归一化方框模糊），半径同样是源图像素，
 *   与抗锯齿无关；对均匀区域（全 0 / 全 255）必须是恒等，不允许"羽化把整块选区变淡"。
 *
 * **重算规则（关键）**：所有参数都必须**从工具原始结果（base）重算**，
 * `applySelectionRefinement(base, params)` 是纯函数、只读 base；
 * **不得**在上一次预览结果上继续叠加——否则滑动参数会把形态学/羽化累计放大（每次 +1px 变 +2、+3…）。
 * 调用方应保存工具原始结果，参数变化时反复用同一 base 调用本函数。
 */
export interface SelectionRefinementParams {
  /** 源图像素单位的形态学半径；正数 = Expand，负数 = Contract，0 = 不处理。 */
  readonly expandPx: number
  /** 源图像素单位的羽化半径；0 = 不处理。 */
  readonly featherPx: number
}

export const SELECTION_REFINEMENT_MAX_RADIUS_PX = 64

export const DEFAULT_SELECTION_REFINEMENT: SelectionRefinementParams = { expandPx: 0, featherPx: 0 }

/**
 * 归一化参数：非有限值 → 0；取整到整数源像素；clamp 到 ±`SELECTION_REFINEMENT_MAX_RADIUS_PX`
 * （feather 取 [0, MAX]）。返回的对象可安全序列化/比较。
 *
 * **取整口径（CUT-01B2 冻结）**：先对**绝对值**四舍五入，再恢复符号（half away from zero）。
 * 这与 Rust `f64::round`（半值远离 0）一致；JS 原生 `Math.round` 对负半值是向 +∞ 取整
 * （`Math.round(-1.5) === -1`，而 Rust 是 `-2`），两侧直接各自取整会产生逐值不一致：
 * - `-0.5 → -1`、`-1.5 → -2`、`-2.5 → -3`；
 * - `1.5 → 2`、`2.5 → 3`；
 * - `-0.4 → -0`（即 0，不产生形态学）；`-63.5 → -64`、`-64.5 → -64`（clamp）。
 * Feather 半径仍只取 [0, MAX]（负值 → 0），语义不变。
 */
export function normalizeSelectionRefinement(
  params: Partial<SelectionRefinementParams> = {},
): SelectionRefinementParams {
  const normalizeSigned = (value: number | undefined): number => {
    const finite = Number.isFinite(value) ? (value as number) : 0
    const magnitude = Math.min(SELECTION_REFINEMENT_MAX_RADIUS_PX, Math.round(Math.abs(finite)))
    // sign(-0.4) === -0；与 0 比较时等价于 0（不会触发形态学）。
    return Math.sign(finite) * magnitude
  }
  const normalizeUnsigned = (value: number | undefined): number => {
    const finite = Number.isFinite(value) ? (value as number) : 0
    return Math.min(SELECTION_REFINEMENT_MAX_RADIUS_PX, Math.max(0, Math.round(finite)))
  }
  return {
    expandPx: normalizeSigned(params.expandPx),
    featherPx: normalizeUnsigned(params.featherPx),
  }
}

function copyRaster(raster: SelectionRaster): SelectionRaster {
  return { width: raster.width, height: raster.height, coverage: Uint8Array.from(raster.coverage) }
}

/**
 * 膨胀（Expand）：逐像素取**半径内**（欧氏距离，圆形结构元）覆盖度的最大值。
 * 半径 0 为恒等；边界外视为 coverage 0（不向画布外扩散）。
 */
export function expandSelectionCoverage(raster: SelectionRaster, radiusPx: number): SelectionRaster {
  return morphology(raster, radiusPx, 'expand')
}

/**
 * 腐蚀（Contract）：逐像素取**半径内**覆盖度的最小值；边界外视为 coverage 0，
 * 因此贴边的选区会从画布边缘收缩（与"选区之外没有覆盖"的语义一致）。
 */
export function contractSelectionCoverage(raster: SelectionRaster, radiusPx: number): SelectionRaster {
  return morphology(raster, radiusPx, 'contract')
}

function morphology(raster: SelectionRaster, radiusPx: number, mode: 'expand' | 'contract'): SelectionRaster {
  assertSelectionRasterSize(raster.width, raster.height)
  const radius = normalizeRadius(radiusPx)
  if (radius === 0) return copyRaster(raster)
  const { width, height } = raster
  const source = raster.coverage
  const output = new Uint8Array(width * height)
  const offsets: Array<{ dx: number; dy: number }> = []
  const limit = radius * radius
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      if (dx * dx + dy * dy <= limit) offsets.push({ dx, dy })
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let value = mode === 'expand' ? 0 : 255
      for (const offset of offsets) {
        const px = x + offset.dx
        const py = y + offset.dy
        // 边界外一律视为 0：Expand 时不影响 max（0），Contract 时会让边缘收缩。
        const sample = px < 0 || py < 0 || px >= width || py >= height ? 0 : source[py * width + px]!
        value = mode === 'expand' ? Math.max(value, sample) : Math.min(value, sample)
      }
      output[y * width + x] = value
    }
  }
  return { width, height, coverage: output }
}

/**
 * 羽化（Feather）：可分离归一化方框模糊（半径 = 归一化后的源像素整数），
 * 内部用四舍五入求均值，边界像素**复制延拓**（clamp-to-edge）——
 * 这样全 255 / 全 0 的均匀区域羽化后仍分别是 255 / 0，不会把整块选区边缘变淡。
 */
export function featherSelectionCoverage(raster: SelectionRaster, radiusPx: number): SelectionRaster {
  assertSelectionRasterSize(raster.width, raster.height)
  // 羽化半径的负数视为 0（与形态学不同：Contract 用专门函数表达，不接受负 feather）。
  const radius = normalizeRadius(Math.max(0, Number.isFinite(radiusPx) ? radiusPx : 0))
  if (radius === 0) return copyRaster(raster)
  const { width, height } = raster
  const window = radius * 2 + 1
  // 水平方向
  const horizontal = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0
      for (let offset = -radius; offset <= radius; offset += 1) {
        const px = Math.min(width - 1, Math.max(0, x + offset))
        sum += raster.coverage[y * width + px]!
      }
      horizontal[y * width + x] = Math.round(sum / window)
    }
  }
  // 垂直方向
  const coverage = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0
      for (let offset = -radius; offset <= radius; offset += 1) {
        const py = Math.min(height - 1, Math.max(0, y + offset))
        sum += horizontal[py * width + x]!
      }
      coverage[y * width + x] = Math.round(sum / window)
    }
  }
  return { width, height, coverage }
}

/**
 * 从**工具原始结果**重算一次完整细化（不累计）：先形态学（expand > 0 膨胀 / < 0 收缩），
 * 再羽化。顺序冻结（形态学在前、羽化在后），因为羽化会软化形态学的硬边界。
 * 纯函数：不修改 `base`。
 */
export function applySelectionRefinement(
  base: SelectionRaster,
  params: Partial<SelectionRefinementParams> = DEFAULT_SELECTION_REFINEMENT,
): SelectionRaster {
  const normalized = normalizeSelectionRefinement(params)
  let result = copyRaster(base)
  if (normalized.expandPx > 0) result = expandSelectionCoverage(result, normalized.expandPx)
  if (normalized.expandPx < 0) result = contractSelectionCoverage(result, -normalized.expandPx)
  if (normalized.featherPx > 0) result = featherSelectionCoverage(result, normalized.featherPx)
  return result
}

function normalizeRadius(radiusPx: number): number {
  const finite = Number.isFinite(radiusPx) ? radiusPx : 0
  return Math.min(SELECTION_REFINEMENT_MAX_RADIUS_PX, Math.max(0, Math.round(Math.abs(finite))))
}

/** 便于测试/日志：把覆盖度渲染成一行可读值（+ 表示 255，. 表示 0，其余为十六进制两位）。 */
export function selectionCoverageToDebugRows(raster: SelectionRaster): string[] {
  const rows: string[] = []
  for (let y = 0; y < raster.height; y += 1) {
    let row = ''
    for (let x = 0; x < raster.width; x += 1) {
      const value = clampSelectionCoverage(raster.coverage[y * raster.width + x]!)
      row += value === 255 ? '+' : value === 0 ? '.' : value.toString(16).padStart(2, '0')
    }
    rows.push(row)
  }
  return rows
}
