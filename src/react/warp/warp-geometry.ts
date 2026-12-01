/**
 * Warp 草稿的几何求值（WARP-02）。
 *
 * 这里只做**纯几何**：给定一份 `LocalWarpDefinition`（规则的列 × 行控制点）和矩形网格里的
 * 任意点，算出该点被网格搬到了哪里。Canvas 预览（`warp-preview.ts`）与 Rust 高质量重采样
 * （WARP-03）必须使用**完全相同的映射**，否则"预览所见"与"确认所得"会不一致。
 *
 * 算法：规则网格**双线性分片**（bilinear-grid，WARP-01 冻结的唯一插值）。
 * 对源空间点 p，先定位它落在哪个单元 (c, r) 及其在单元内的归一化坐标 (u, v)，再在
 * 该单元四角控制点的**当前位置**上做双线性插值：
 *
 *   warp(p) = (1-u)(1-v)·P_tl + u(1-v)·P_tr + (1-u)v·P_bl + uv·P_br
 *
 * 该映射是分段双线性且**连续**的（相邻单元在共享边上取值相同），单元内部退化为仿射，
 * 因此在控制点不动时是恒等映射 —— 这是"未拖动控制点时预览必须与源图逐像素一致"的依据。
 *
 * 所有输入输出均为浮点像素坐标；不在本模块内做取整，取整只发生在真正采样像素的地方。
 */

import {
  createLocalWarpGridFromDefinition,
  localWarpCellCorners,
  type LocalWarpControlPoint,
  type LocalWarpDefinition,
  type LocalWarpPoint,
  type LocalWarpRect,
} from '../../core/index.js'

/** 双线性采样权重：四角依次对应 左上 / 右上 / 右下 / 左下。 */
export interface LocalWarpBilinearWeights {
  readonly topLeft: number
  readonly topRight: number
  readonly bottomRight: number
  readonly bottomLeft: number
}

/** 点在其所属网格单元中的定位结果。 */
export interface LocalWarpCellLocation {
  readonly column: number
  readonly row: number
  /** 单元内归一化横坐标，0 = 左边界，1 = 右边界。 */
  readonly u: number
  /** 单元内归一化纵坐标，0 = 上边界，1 = 下边界。 */
  readonly v: number
}

function clamp01(value: number): number {
  if (!(value > 0)) return 0
  return value >= 1 ? 1 : value
}

/**
 * 点是否落在网格 `bounds` 内（含边界）。
 *
 * 边界外不参与变形：WARP 只影响网格覆盖区域，区外像素必须保持原样。
 */
export function isPointInsideWarpBounds(point: LocalWarpPoint, bounds: LocalWarpRect): boolean {
  return point.x >= bounds.x
    && point.x <= bounds.x + bounds.width
    && point.y >= bounds.y
    && point.y <= bounds.y + bounds.height
}

/**
 * 把源空间点定位到网格单元。
 *
 * 边界上的点按"右侧/下侧单元"归属（浮点比较用容差，避免 `bounds.x + width` 因累积误差
 * 被判定为越界）。退化输入（行列 < 2、宽高为 0）返回 `undefined`。
 */
export function locateWarpCell(
  point: LocalWarpPoint,
  definition: Pick<LocalWarpDefinition, 'bounds' | 'columns' | 'rows'>,
): LocalWarpCellLocation | undefined {
  const { bounds, columns, rows } = definition
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return undefined
  if (columns < 2 || rows < 2) return undefined
  if (!(bounds.width > 0) || !(bounds.height > 0)) return undefined
  if (!isPointInsideWarpBounds(point, bounds)) return undefined

  const columnSegments = columns - 1
  const rowSegments = rows - 1
  const cellWidth = bounds.width / columnSegments
  const cellHeight = bounds.height / rowSegments

  // 最后一列/行由 clamp 吸收，保证点在右/下边界时仍落在最后一个合法单元里。
  const rawColumn = Math.floor((point.x - bounds.x) / cellWidth)
  const rawRow = Math.floor((point.y - bounds.y) / cellHeight)
  const column = Math.min(columnSegments - 1, Math.max(0, rawColumn))
  const row = Math.min(rowSegments - 1, Math.max(0, rawRow))

  return {
    column,
    row,
    u: clamp01((point.x - (bounds.x + column * cellWidth)) / cellWidth),
    v: clamp01((point.y - (bounds.y + row * cellHeight)) / cellHeight),
  }
}

/** 由单元内归一化坐标得到四角双线性权重。 */
export function bilinearWeights(u: number, v: number): LocalWarpBilinearWeights {
  const cu = clamp01(u)
  const cv = clamp01(v)
  return {
    topLeft: (1 - cu) * (1 - cv),
    topRight: cu * (1 - cv),
    bottomRight: cu * cv,
    bottomLeft: (1 - cu) * cv,
  }
}

/**
 * 按行优先下标取控制点当前位置。
 *
 * `LocalWarpDefinition` 的控制点数组按 `row * columns + column` 存放（WARP-01 冻结）；
 * 这里不做排序假设，统一用下标直取，缺失点返回 `undefined`。
 */
export function controlPointPositionAt(
  points: readonly LocalWarpControlPoint[],
  columns: number,
  column: number,
  row: number,
): LocalWarpPoint | undefined {
  const point = points[row * columns + column]
  return point ? point.position : undefined
}

/**
 * 把源空间的点按网格映射到目标空间。
 *
 * 返回值语义：
 * - 点不在 `bounds` 内 → 返回**原点**（调用方据此保持源像素不变）；
 * - 网格拓扑非法（行列 < 2 / 尺寸为 0）→ 返回原点（不产生变形）；
 * - 否则返回双线性插值后的浮点目标坐标。
 *
 * 注意：目标坐标**允许落在 bounds 之外**（控制点被拖出去时），越界由边界模式决定采样策略。
 */
export function warpPoint(
  point: LocalWarpPoint,
  definition: LocalWarpDefinition,
): LocalWarpPoint {
  const location = locateWarpCell(point, definition)
  if (!location) return { x: point.x, y: point.y }

  const { column, row, u, v } = location
  const { columns } = definition
  const topLeft = controlPointPositionAt(definition.controlPoints, columns, column, row)
  const topRight = controlPointPositionAt(definition.controlPoints, columns, column + 1, row)
  const bottomRight = controlPointPositionAt(definition.controlPoints, columns, column + 1, row + 1)
  const bottomLeft = controlPointPositionAt(definition.controlPoints, columns, column, row + 1)
  if (!topLeft || !topRight || !bottomRight || !bottomLeft) return { x: point.x, y: point.y }

  const weights = bilinearWeights(u, v)
  return {
    x: weights.topLeft * topLeft.x
      + weights.topRight * topRight.x
      + weights.bottomRight * bottomRight.x
      + weights.bottomLeft * bottomLeft.x,
    y: weights.topLeft * topLeft.y
      + weights.topRight * topRight.y
      + weights.bottomRight * bottomRight.y
      + weights.bottomLeft * bottomLeft.y,
  }
}

/**
 * 批量映射一组点，顺序与输入一致。
 *
 * Canvas 预览的网格线/控制点叠层与测试取样都走这个入口，避免各处各写一遍插值。
 */
export function warpPoints(
  points: readonly LocalWarpPoint[],
  definition: LocalWarpDefinition,
): readonly LocalWarpPoint[] {
  const result: LocalWarpPoint[] = new Array(points.length)
  for (let index = 0; index < points.length; index += 1) {
    result[index] = warpPoint(points[index]!, definition)
  }
  return result
}

/** 网格单元的四个角在**目标空间**的位置（顺序：左上 / 右上 / 右下 / 左下）。 */
export function warpCellCorners(
  definition: LocalWarpDefinition,
  column: number,
  row: number,
): readonly LocalWarpPoint[] | undefined {
  const corners = localWarpCellCorners(definition.columns, definition.rows, column, row)
  const topology = createLocalWarpGridFromDefinition(definition)
  if (!corners || !topology) return undefined

  const positions: LocalWarpPoint[] = []
  for (const nodeIndex of [corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft]) {
    const node = topology.nodes[nodeIndex]
    if (!node) return undefined
    positions.push(warpPoint(node.source, definition))
  }
  return positions
}

/**
 * 网格线（横线与竖线）在目标空间的折线。
 *
 * 用于 Canvas 叠层绘制：每个格子边上取若干细分点后再映射，才能在单元边弯曲时画出真实形状。
 * 返回 `horizontal[行]` 与 `vertical[列]` 两条折线集合。
 */
export function warpGridPolylines(
  definition: LocalWarpDefinition,
  segmentsPerCell = 1,
): { readonly horizontal: readonly (readonly LocalWarpPoint[])[]; readonly vertical: readonly (readonly LocalWarpPoint[])[] } {
  const topology = createLocalWarpGridFromDefinition(definition)
  const steps = Math.max(1, Math.floor(segmentsPerCell))
  if (!topology) return { horizontal: [], vertical: [] }

  const { bounds, columns, rows } = definition
  const cellWidth = bounds.width / (columns - 1)
  const cellHeight = bounds.height / (rows - 1)

  const horizontal: LocalWarpPoint[][] = []
  for (let row = 0; row < rows; row += 1) {
    const line: LocalWarpPoint[] = []
    const y = bounds.y + row * cellHeight
    const sampleCount = (columns - 1) * steps
    for (let index = 0; index <= sampleCount; index += 1) {
      line.push(warpPoint({ x: bounds.x + (index / sampleCount) * bounds.width, y }, definition))
    }
    horizontal.push(line)
  }

  const vertical: LocalWarpPoint[][] = []
  for (let column = 0; column < columns; column += 1) {
    const line: LocalWarpPoint[] = []
    const x = bounds.x + column * cellWidth
    const sampleCount = (rows - 1) * steps
    for (let index = 0; index <= sampleCount; index += 1) {
      line.push(warpPoint({ x, y: bounds.y + (index / sampleCount) * bounds.height }, definition))
    }
    vertical.push(line)
  }

  return { horizontal, vertical }
}

/**
 * 判断网格是否"未被拖动"（所有控制点当前位置都等于源坐标）。
 *
 * 用于禁用无意义的确认：几何未变时确认会生成一张与源图相同的派生资产，纯属噪音。
 * 容差 1e-6 像素，吸收浮点往返误差（属性栏输入 → 数值 → 回写）。
 */
export function isWarpGridIdentity(definition: LocalWarpDefinition, epsilon = 1e-6): boolean {
  for (const point of definition.controlPoints) {
    if (Math.abs(point.position.x - point.source.x) > epsilon) return false
    if (Math.abs(point.position.y - point.source.y) > epsilon) return false
  }
  return true
}