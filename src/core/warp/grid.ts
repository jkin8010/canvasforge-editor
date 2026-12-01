/**
 * Local Warp 网格拓扑、控制点索引与受影响区域（WARP-01 冻结）。
 *
 * 本模块的全部函数都是**纯函数**，不读全局状态、不做 I/O、不抛异常（除文档化说明的
 * 拓扑非法分支返回 `undefined` 外）。几何结果与 `previewQuality` / `renderQuality`
 * 完全无关：质量只影响采样方式，不影响节点位置、索引与 bounds。
 */

import type {
  LocalWarpAffectedArea,
  LocalWarpControlPoint,
  LocalWarpDefinition,
  LocalWarpGridNode,
  LocalWarpGridTopology,
  LocalWarpRect,
} from './types.js'

/** 网格节点 ID 前缀；节点 ID 只由拓扑下标决定。 */
const NODE_ID_PREFIX = 'grid'

/** 连续编号的网格下标（`{ offset, length }`），用于 Processor 的顶点/分割线数组布局。 */
export interface LocalWarpIndexRange {
  readonly offset: number
  readonly length: number
}

/**
 * 规则网格索引布局（行优先），冻结给 Processor 与 Canvas 共同使用：
 *
 * - `nodeIndex(column, row) = row * columns + column`；
 * - 顶点数组长度 `columns * rows`；
 * - 列 `c` 的双线性单元从 `c` 到 `c + 1`，共 `columns - 1` 段；行同理；
 * - 每个单元格 `(c, r)` 的四个角点按 **左上 → 右上 → 右下 → 左下**（顺时针、屏幕坐标 y 向下）
 *   排列，与 WebGL `TRIANGLE_STRIP` / Rust 侧四角索引一致。
 */
export interface LocalWarpGridIndexLayout {
  readonly columns: number
  readonly rows: number
  readonly columnSegments: number
  readonly rowSegments: number
  readonly vertexCount: number
  readonly cellCount: number
  /** 顶点数组：`nodes` 的扁平索引范围（即 `[0, vertexCount)`）。 */
  readonly vertexRange: LocalWarpIndexRange
}

/** 单个双线性单元的四角顶点下标（左上 → 右上 → 右下 → 左下）。 */
export interface LocalWarpCellCorners {
  readonly cellIndex: number
  readonly column: number
  readonly row: number
  readonly topLeft: number
  readonly topRight: number
  readonly bottomRight: number
  readonly bottomLeft: number
}

/** 网格非法（列/行不是 ≥ 2 的整数）时的返回类型。 */
export type LocalWarpGridResult<T> = T | undefined

/**
 * 按 `columns × rows` 生成规则网格节点（行优先）。
 *
 * 节点源坐标按 `bounds` 均分推导：`x = bounds.x + column * cellWidth`，
 * 边界列/行精确落在 `bounds` 命中矩形边缘（避免浮点累积导致最后一列偏移）。
 * `columns < 2` 或 `rows < 2`（无法形成单元格）时返回 `undefined`。
 */
export function createLocalWarpGrid(
  bounds: LocalWarpRect,
  columns: number,
  rows: number,
): LocalWarpGridResult<LocalWarpGridTopology> {
  const layout = createLocalWarpIndexLayout(columns, rows)
  if (!layout || !isUsableRect(bounds)) return undefined

  const nodes: LocalWarpGridNode[] = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      nodes.push({
        id: `${NODE_ID_PREFIX}:${column}:${row}`,
        column,
        row,
        source: {
          x: axisCoordinate(bounds.x, bounds.width, column, columns),
          y: axisCoordinate(bounds.y, bounds.height, row, rows),
        },
      })
    }
  }

  return {
    space: 'layer',
    bounds: { ...bounds },
    columns,
    rows,
    columnSegments: layout.columnSegments,
    rowSegments: layout.rowSegments,
    cellWidth: bounds.width / layout.columnSegments,
    cellHeight: bounds.height / layout.rowSegments,
    nodes,
  }
}

/** 生成索引布局（不依赖 bounds）。 */
export function createLocalWarpIndexLayout(
  columns: number,
  rows: number,
): LocalWarpGridResult<LocalWarpGridIndexLayout> {
  if (!Number.isInteger(columns) || !Number.isInteger(rows) || columns < 2 || rows < 2) return undefined
  const vertexCount = columns * rows
  return {
    columns,
    rows,
    columnSegments: columns - 1,
    rowSegments: rows - 1,
    vertexCount,
    cellCount: (columns - 1) * (rows - 1),
    vertexRange: { offset: 0, length: vertexCount },
  }
}

/** 由定义推导网格拓扑（`space` 原样带出；bounds 取定义的 `bounds`）。 */
export function createLocalWarpGridFromDefinition(
  definition: Pick<LocalWarpDefinition, 'bounds' | 'columns' | 'rows' | 'space'>,
): LocalWarpGridResult<LocalWarpGridTopology> {
  const topology = createLocalWarpGrid(definition.bounds, definition.columns, definition.rows)
  return topology ? { ...topology, space: definition.space } : undefined
}

/** 网格下标 → 行优先线性下标；越界返回 `undefined`。 */
export function localWarpNodeIndex(
  columns: number,
  rows: number,
  column: number,
  row: number,
): number | undefined {
  if (!Number.isInteger(column) || !Number.isInteger(row)) return undefined
  if (column < 0 || column >= columns || row < 0 || row >= rows) return undefined
  return row * columns + column
}

/** 线性下标 → 网格下标；越界返回 `undefined`。 */
export function localWarpCellCoordinate(
  columns: number,
  rows: number,
  index: number,
): { readonly column: number; readonly row: number } | undefined {
  if (!Number.isInteger(index) || index < 0 || index >= columns * rows) return undefined
  return { column: index % columns, row: Math.floor(index / columns) }
}

/** 单个双线性单元的四角节点下标；单元越界返回 `undefined`。 */
export function localWarpCellCorners(
  columns: number,
  rows: number,
  column: number,
  row: number,
): LocalWarpGridResult<LocalWarpCellCorners> {
  if (column < 0 || column >= columns - 1 || row < 0 || row >= rows - 1) return undefined
  const topLeft = localWarpNodeIndex(columns, rows, column, row)!
  const topRight = localWarpNodeIndex(columns, rows, column + 1, row)!
  const bottomRight = localWarpNodeIndex(columns, rows, column + 1, row + 1)!
  const bottomLeft = localWarpNodeIndex(columns, rows, column, row + 1)!
  return { cellIndex: row * (columns - 1) + column, column, row, topLeft, topRight, bottomRight, bottomLeft }
}

/** 全部双线性单元（行优先）。 */
export function listLocalWarpCellCorners(columns: number, rows: number): readonly LocalWarpCellCorners[] {
  const layout = createLocalWarpIndexLayout(columns, rows)
  if (!layout) return []
  const cells: LocalWarpCellCorners[] = []
  for (let row = 0; row < layout.rowSegments; row += 1) {
    for (let column = 0; column < layout.columnSegments; column += 1) {
      cells.push(localWarpCellCorners(columns, rows, column, row)!)
    }
  }
  return cells
}

/**
 * 控制点 ID 索引，供 UI 与 Processor 做 O(1) 查找。
 *
 * 重复 ID 视为契约违规（定义在校验阶段已被拒绝）；这里**保留第一个**并记录冲突，
 * 不在读取时抛异常，避免把数据错误升级成运行时崩溃。
 */
export interface LocalWarpControlPointIndex {
  readonly byId: ReadonlyMap<string, LocalWarpControlPoint>
  readonly bySlot: ReadonlyMap<string, LocalWarpControlPoint>
  readonly duplicateIds: readonly string[]
}

export function createLocalWarpControlPointIndex(
  controlPoints: readonly LocalWarpControlPoint[],
): LocalWarpControlPointIndex {
  const byId = new Map<string, LocalWarpControlPoint>()
  const bySlot = new Map<string, LocalWarpControlPoint>()
  const duplicateIds: string[] = []
  for (const point of controlPoints) {
    if (byId.has(point.id)) {
      if (!duplicateIds.includes(point.id)) duplicateIds.push(point.id)
    } else {
      byId.set(point.id, point)
    }
    bySlot.set(`${point.column}:${point.row}`, point)
  }
  return { byId, bySlot, duplicateIds }
}

/** 按稳定 ID 查找控制点。 */
export function findLocalWarpControlPoint(
  definition: Pick<LocalWarpDefinition, 'controlPoints'>,
  id: string,
): LocalWarpControlPoint | undefined {
  return definition.controlPoints.find((point) => point.id === id)
}

/** 按 (column,row) 查找控制点。 */
export function findLocalWarpControlPointAt(
  definition: Pick<LocalWarpDefinition, 'controlPoints'>,
  column: number,
  row: number,
): LocalWarpControlPoint | undefined {
  return definition.controlPoints.find((point) => point.column === column && point.row === row)
}

/** 轴对齐矩形（允许空矩形：width/height 可为 0）。 */
function isUsableRect(rect: LocalWarpRect): boolean {
  return Number.isFinite(rect.x)
    && Number.isFinite(rect.y)
    && Number.isFinite(rect.width)
    && Number.isFinite(rect.height)
    && rect.width > 0
    && rect.height > 0
}

/** 网格轴坐标：首尾精确命中边界，中间按比例均分。 */
function axisCoordinate(start: number, size: number, index: number, count: number): number {
  if (index === 0) return start
  if (index === count - 1) return start + size
  return start + (size * index) / (count - 1)
}

/** 点是否落在（闭区间）矩形内。 */
export function isLocalWarpPointInRect(
  point: { readonly x: number; readonly y: number },
  rect: LocalWarpRect,
): boolean {
  return point.x >= rect.x
    && point.x <= rect.x + rect.width
    && point.y >= rect.y
    && point.y <= rect.y + rect.height
}

/**
 * 受影响区域 = 源 bounds ∪ 目标 bounds（控制点当前坐标的 AABB）。
 *
 * - 只做几何并集，**不与 Mask、不与资产矩形求交**：限定像素范围由 `influence` 与
 *   `maskAssetId` / `selectionDefinition` 表达，在 Processor 与 UI overlay 阶段再求交；
 * - `exceedsSource` 表示并集是否越出源资产矩形 `[0,w] × [0,h]`（`layer` 空间下有意义；
 *   `document-selection` 空间没有资产尺寸，恒为 `false`，由调用方另行判断）。
 *
 * `layer` 空间下调用方应传入源资产尺寸（`assetSize`）；不传则不做越界判断。
 */
export function computeLocalWarpAffectedArea(
  definition: Pick<LocalWarpDefinition, 'space' | 'bounds' | 'controlPoints'>,
  assetSize?: { readonly width: number; readonly height: number },
): LocalWarpAffectedArea {
  const sourceBounds = { ...definition.bounds }
  const targetBounds = computeLocalWarpTargetBounds(definition.controlPoints)
  const bounds = unionRect(sourceBounds, targetBounds)
  const exceedsSource = definition.space === 'layer' && assetSize !== undefined
    ? !isRectInsideAsset(bounds, assetSize)
    : false
  return { space: definition.space, sourceBounds, targetBounds, bounds, exceedsSource }
}

/** 控制点当前坐标的 AABB；空数组返回退化矩形（位于原点、宽高为 0）。 */
export function computeLocalWarpTargetBounds(
  controlPoints: readonly LocalWarpControlPoint[],
): LocalWarpRect {
  if (controlPoints.length === 0) return { x: 0, y: 0, width: 0, height: 0 }
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const point of controlPoints) {
    const { x, y } = point.position
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/** 两个矩形的并集（任一为空矩形时返回另一个）。 */
export function unionRect(left: LocalWarpRect, right: LocalWarpRect): LocalWarpRect {
  const leftEmpty = left.width === 0 || left.height === 0
  const rightEmpty = right.width === 0 || right.height === 0
  if (leftEmpty && rightEmpty) return { x: 0, y: 0, width: 0, height: 0 }
  if (leftEmpty) return { ...right }
  if (rightEmpty) return { ...left }
  const x = Math.min(left.x, right.x)
  const y = Math.min(left.y, right.y)
  const maxX = Math.max(left.x + left.width, right.x + right.width)
  const maxY = Math.max(left.y + left.height, right.y + right.height)
  return { x, y, width: maxX - x, height: maxY - y }
}

/**
 * 点是否落在受影响区域内（源 bounds ∪ 目标 bounds，闭区间）。
 *
 * 注意：这里是**轴对齐包围盒**判定（用于 culling、命中测试与增量重绘范围），
 * 不代表网格内的精确映射域；精确判定需要由 Processor 的逆映射完成。
 */
export function isLocalWarpPointAffected(
  definition: Pick<LocalWarpDefinition, 'space' | 'bounds' | 'controlPoints'>,
  point: { readonly x: number; readonly y: number },
  assetSize?: { readonly width: number; readonly height: number },
): boolean {
  return isLocalWarpPointInRect(point, computeLocalWarpAffectedArea(definition, assetSize).bounds)
}

/**
 * 矩形是否完全落在受影响区域内（用于判断某个脏区是否需要重算）。
 */
export function isLocalWarpRectAffected(
  definition: Pick<LocalWarpDefinition, 'space' | 'bounds' | 'controlPoints'>,
  rect: LocalWarpRect,
  assetSize?: { readonly width: number; readonly height: number },
): boolean {
  const area = computeLocalWarpAffectedArea(definition, assetSize)
  return rect.x >= area.bounds.x
    && rect.y >= area.bounds.y
    && rect.x + rect.width <= area.bounds.x + area.bounds.width
    && rect.y + rect.height <= area.bounds.y + area.bounds.height
}

function isRectInsideAsset(
  rect: LocalWarpRect,
  assetSize: { readonly width: number; readonly height: number },
): boolean {
  return rect.x >= 0
    && rect.y >= 0
    && rect.x + rect.width <= assetSize.width
    && rect.y + rect.height <= assetSize.height
}