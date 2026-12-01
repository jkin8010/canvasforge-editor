/**
 * Selection 坐标 / DPR 契约（CUT-01A 冻结）。
 *
 * 三套坐标系，**只有前两套参与选区计算**：
 * 1. **文档坐标（document pixel）**：文档画布像素，与文档模型一致（1 单位 = 1 文档像素）。
 * 2. **选区像素坐标（selection pixel = 源资产像素）**：选区栅格 / 遮罩资产像素；
 *    栅格尺寸 = 源资产尺寸（`assetWidth × assetHeight`），与遮罩资产逐像素对应。
 *    文档坐标 ↔ 选区像素 的映射由本模块给出：以图层在文档中的矩形
 *    `(layer.x, layer.y, layer.width·|scaleX|, layer.height·|scaleY|)` 为范围线性映射，
 *    再按 `flipX/flipY` 镜像。
 * 3. **画布/屏幕坐标（CSS px）**：只属于视口层，冻结在既有的
 *    `canvas = document * zoom + pan` 约定（FIX-VIEWPORT-COORD）里。
 *
 * **DPR 规则**：选区数值永远不读 `window.devicePixelRatio`，也不使用 CSS 像素或设备像素。
 * 屏幕/DPR 只影响位图渲染分辨率；同一文档在任意缩放/DPR 下，写入的选区像素值必须逐位相同。
 *
 * **取整规则**：
 * - 点 → 像素：`floor` 到所在像素（右/下边界点夹到最后一像素），即"点所在的像素"；
 * - 像素 → 点：返回该像素左上角的文档坐标；
 * - 矩形：文档矩形 → 像素矩形用 `floor(min) / ceil(max)`，保证**覆盖**矩形碰到的所有像素；
 *   像素矩形 → 文档矩形同理换算两端点后取 min/max。
 *
 * **有意不覆盖**：旋转 / 斜切（rotation / skew）图层的像素映射不在本卡范围。这类图层
 * 必须由 UI 先把笔迹投影到未旋转的图层像素空间再进入本映射；本模块只接受
 * 轴对齐 + 缩放 + 翻转的图层框。传入旋转值会被显式拒绝，避免静默算错。
 */

export interface SelectionLayerBox {
  /** 图层框左上角在文档坐标中的 x。 */
  readonly x: number
  /** 图层框左上角在文档坐标中的 y。 */
  readonly y: number
  /** 图层未缩放尺寸（文档单位）。 */
  readonly width: number
  readonly height: number
  readonly scaleX: number
  readonly scaleY: number
  readonly flipX?: boolean
  readonly flipY?: boolean
  /** 显式禁止旋转/斜切：非 0 直接拒绝（见模块注释）。 */
  readonly rotation?: number
  readonly skewX?: number
  readonly skewY?: number
}

export interface SelectionPixelSpace {
  readonly assetWidth: number
  readonly assetHeight: number
  readonly layer: SelectionLayerBox
}

export interface SelectionPixelPoint {
  readonly x: number
  readonly y: number
}

export interface SelectionDocumentRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface SelectionPixelRect extends SelectionDocumentRect {}

/** 创建并校验映射。非法尺寸/非有限值/旋转斜切都会抛错（不静默降级）。 */
export function createSelectionPixelSpace(input: SelectionPixelSpace): SelectionPixelSpace {
  const { assetWidth, assetHeight, layer } = input
  if (!Number.isInteger(assetWidth) || assetWidth <= 0) throw new RangeError('Selection asset width must be a positive integer')
  if (!Number.isInteger(assetHeight) || assetHeight <= 0) throw new RangeError('Selection asset height must be a positive integer')
  if (!Number.isFinite(layer.x) || !Number.isFinite(layer.y)) throw new RangeError('Selection layer position must be finite')
  if (!(layer.width > 0) || !(layer.height > 0)) throw new RangeError('Selection layer size must be positive')
  if (!Number.isFinite(layer.scaleX) || !Number.isFinite(layer.scaleY)) throw new RangeError('Selection layer scale must be finite')
  if (layer.scaleX === 0 || layer.scaleY === 0) throw new RangeError('Selection layer scale must be non-zero')
  if (layer.rotation !== undefined && layer.rotation !== 0) throw new RangeError('Selection pixel mapping does not support rotation')
  if (layer.skewX !== undefined && layer.skewX !== 0) throw new RangeError('Selection pixel mapping does not support skew')
  if (layer.skewY !== undefined && layer.skewY !== 0) throw new RangeError('Selection pixel mapping does not support skew')
  return {
    assetWidth,
    assetHeight,
    layer: {
      ...layer,
      flipX: Boolean(layer.flipX),
      flipY: Boolean(layer.flipY),
    },
  }
}

/** 文档单位 / 选区像素（每个源像素在文档中占多少单位）。缩放只取绝对值，方向由 flip 决定。 */
export function selectionPixelUnitSize(space: SelectionPixelSpace): { x: number; y: number } {
  return {
    x: (space.layer.width * Math.abs(space.layer.scaleX)) / space.assetWidth,
    y: (space.layer.height * Math.abs(space.layer.scaleY)) / space.assetHeight,
  }
}

/**
 * 文档长度 → 源像素长度（给 Expand/Contract/Feather 的半径换算；四舍五入到整数像素）。
 *
 * 半径是标量而图层可能非等比缩放（`unit.x !== unit.y`）：此时取**较小的文档单位**
 * （= 较大的像素数），保证该半径在两个轴向上都不小于文档长度（保守覆盖）。
 * UI 若需要精确的各向异性半径，应直接以源像素表达参数（契约的本意）。
 */
export function documentLengthToSelectionPixels(space: SelectionPixelSpace, length: number): number {
  const unit = selectionPixelUnitSize(space)
  const px = length / Math.min(unit.x, unit.y)
  return Math.max(0, Math.round(Number.isFinite(px) ? px : 0))
}

/** 文档点 → 所在选区像素下标（floor + 夹取到 [0, dim-1]）。 */
export function documentPointToSelectionPixel(
  space: SelectionPixelSpace,
  point: { readonly x: number; readonly y: number },
): SelectionPixelPoint {
  const unit = selectionPixelUnitSize(space)
  const spanX = space.layer.width * Math.abs(space.layer.scaleX)
  const spanY = space.layer.height * Math.abs(space.layer.scaleY)
  const u = clamp01((point.x - space.layer.x) / spanX)
  const v = clamp01((point.y - space.layer.y) / spanY)
  const sourceX = (space.layer.flipX ? 1 - u : u) * space.assetWidth
  const sourceY = (space.layer.flipY ? 1 - v : v) * space.assetHeight
  return {
    x: clampIndex(Math.floor(sourceX), space.assetWidth),
    y: clampIndex(Math.floor(sourceY), space.assetHeight),
  }
}

/** 选区像素 → 该像素左上角的文档坐标（flip 已处理）。 */
export function selectionPixelToDocumentPoint(
  space: SelectionPixelSpace,
  pixel: SelectionPixelPoint,
): { readonly x: number; readonly y: number } {
  const rect = selectionPixelToDocumentRect(space, { x: pixel.x, y: pixel.y, width: 1, height: 1 })
  return { x: rect.x, y: rect.y }
}

/** 选区像素矩形 → 覆盖它的文档矩形（flip 时左/右、上/下会交换）。 */
export function selectionPixelToDocumentRect(
  space: SelectionPixelSpace,
  rect: SelectionPixelRect,
): SelectionDocumentRect {
  const spanX = space.layer.width * Math.abs(space.layer.scaleX)
  const spanY = space.layer.height * Math.abs(space.layer.scaleY)
  const x0 = space.layer.x + pixelFractionToDocument(rect.x, space.assetWidth, space.layer.flipX) * spanX
  const x1 = space.layer.x + pixelFractionToDocument(rect.x + rect.width, space.assetWidth, space.layer.flipX) * spanX
  const y0 = space.layer.y + pixelFractionToDocument(rect.y, space.assetHeight, space.layer.flipY) * spanY
  const y1 = space.layer.y + pixelFractionToDocument(rect.y + rect.height, space.assetHeight, space.layer.flipY) * spanY
  return {
    x: Math.min(x0, x1),
    y: Math.min(y0, y1),
    width: Math.abs(x1 - x0),
    height: Math.abs(y1 - y0),
  }
}

/** 文档矩形 → 覆盖其全部像素的选区像素矩形（floor/ceil + 夹取）。 */
export function documentRectToSelectionPixelRect(
  space: SelectionPixelSpace,
  rect: SelectionDocumentRect,
): SelectionPixelRect {
  const spanX = space.layer.width * Math.abs(space.layer.scaleX)
  const spanY = space.layer.height * Math.abs(space.layer.scaleY)
  const left = (rect.x - space.layer.x) / spanX
  const right = (rect.x + rect.width - space.layer.x) / spanX
  const top = (rect.y - space.layer.y) / spanY
  const bottom = (rect.y + rect.height - space.layer.y) / spanY
  const x0 = Math.floor(documentFractionToPixel(Math.min(left, right), space.assetWidth, space.layer.flipX))
  const x1 = Math.ceil(documentFractionToPixel(Math.max(left, right), space.assetWidth, space.layer.flipX))
  const y0 = Math.floor(documentFractionToPixel(Math.min(top, bottom), space.assetHeight, space.layer.flipY))
  const y1 = Math.ceil(documentFractionToPixel(Math.max(top, bottom), space.assetHeight, space.layer.flipY))
  const clampedX0 = clampIndex(Math.min(x0, x1), space.assetWidth)
  const clampedX1 = clampIndex(Math.max(x0, x1), space.assetWidth)
  const clampedY0 = clampIndex(Math.min(y0, y1), space.assetHeight)
  const clampedY1 = clampIndex(Math.max(y0, y1), space.assetHeight)
  return {
    x: clampedX0,
    y: clampedY0,
    width: Math.max(0, clampedX1 - clampedX0),
    height: Math.max(0, clampedY1 - clampedY0),
  }
}

function pixelFractionToDocument(pixel: number, assetSize: number, flip: boolean | undefined): number {
  const fraction = pixel / assetSize
  return flip ? 1 - fraction : fraction
}

function documentFractionToPixel(fraction: number, assetSize: number, flip: boolean | undefined): number {
  const clamped = clamp01(fraction)
  return (flip ? 1 - clamped : clamped) * assetSize
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}

function clampIndex(value: number, size: number): number {
  if (!Number.isFinite(value) || value < 0) return 0
  if (value > size - 1) return size - 1
  return value
}
