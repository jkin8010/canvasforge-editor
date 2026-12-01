/**
 * Local Warp 定义工厂与结构化校验（WARP-01 冻结）。
 *
 * 设计原则：
 * 1. **fail closed**：校验失败返回结构化 `errors`（错误码 + 字段路径 + 中文说明），
 *    不抛裸字符串、不静默降级；调用方必须显式处理 `ok: false`。
 * 2. 校验只消费纯数据，不读全局状态、不访问文档、不碰 DOM。
 * 3. 校验覆盖：必填字段与类型、数值有限性、网格尺寸上限、行列与控制点数量/下标一致、
 *    控制点 ID 唯一、源坐标落在资产矩形内、interpolation/capability/quality 白名单、
 *    坐标空间与 Selection 的绑定约束。
 *
 * `layer` 空间下控制点的**当前**坐标允许越界（用户可把点拖出资产矩形，由 `edgeMode`
 * 决定取边还是透明）；**源**坐标必须落在资产矩形内，否则说明网格本身建错了。
 */

import type {
  LocalWarpControlPoint,
  LocalWarpDefinition,
  LocalWarpEdgeMode,
  LocalWarpError,
  LocalWarpErrorCode,
  LocalWarpInfluence,
  LocalWarpInterpolation,
  LocalWarpPoint,
  LocalWarpQuality,
  LocalWarpRect,
  LocalWarpSpace,
  LocalWarpValidationResult,
} from './types.js'
import {
  LOCAL_WARP_QUALITIES,
  WARP_ALGORITHM_VERSION,
  WARP_GRID_MAX_COLUMNS,
  WARP_GRID_MAX_ROWS,
  WARP_GRID_MIN_DIVISIONS,
  WARP_REQUIRED_CAPABILITIES,
} from './types.js'

/** 第一版唯一可实现的插值算法；MLS/TPS 是预留扩展位，此处按 fail closed 拒绝。 */
const KNOWN_SPACES: readonly LocalWarpSpace[] = ['layer', 'document-selection']
const KNOWN_EDGE_MODES: readonly LocalWarpEdgeMode[] = ['clamp', 'transparent']
const KNOWN_INFLUENCES: readonly LocalWarpInfluence[] = ['mask', 'warp-bounds']
/** 第一版唯一可实现的插值算法；MLS/TPS 是预留扩展位，此处按 fail closed 拒绝。 */
const IMPLEMENTED_INTERPOLATIONS: readonly LocalWarpInterpolation[] = ['bilinear-grid']

/** 创建控制点时的输入：`id` 必填，`column`/`row` 必填，源/当前坐标可省略（省略 = 重合于网格节点）。 */
export interface LocalWarpControlPointInput {
  readonly id: string
  readonly column: number
  readonly row: number
  readonly source: LocalWarpPoint
  readonly position?: LocalWarpPoint
  readonly pinned?: boolean
  readonly locked?: boolean
  readonly weight?: number
}

export interface CreateLocalWarpDefinitionInput {
  readonly sourceAssetId: string
  readonly sourceRevision: string
  readonly documentId: string
  readonly layerId?: string
  readonly selectionRevision?: string
  readonly space: LocalWarpSpace
  readonly bounds: LocalWarpRect
  readonly columns: number
  readonly rows: number
  readonly controlPoints: readonly LocalWarpControlPointInput[]
  readonly interpolation?: LocalWarpInterpolation
  readonly edgeMode?: LocalWarpEdgeMode
  readonly influence?: LocalWarpInfluence
  readonly previewQuality?: LocalWarpQuality
  readonly renderQuality?: LocalWarpQuality
  readonly maskAssetId?: string
  readonly selectionDefinition?: unknown
  readonly baseRevision: string
  readonly warpRevision?: number
  readonly algorithmVersion?: number
  readonly capabilities?: { readonly required?: readonly string[]; readonly optional?: readonly string[] }
}

/**
 * 创建一个规范化后的 `LocalWarpDefinition`。
 *
 * 只做结构规范化（补齐默认值、`position` 缺省取 `source`），**不做几何校验**：
 * 校验请调用 `validateLocalWarpDefinition`。这样创建的网格（如列/行超限）仍可被手工构造
 * 用于测试错误分支。
 */
export function createLocalWarpDefinition(input: CreateLocalWarpDefinitionInput): LocalWarpDefinition {
  const requiredCapabilities = input.capabilities?.required ?? WARP_REQUIRED_CAPABILITIES
  const optionalCapabilities = [
    ...(input.capabilities?.optional ?? []),
  ]
  if (input.maskAssetId !== undefined || input.selectionDefinition !== undefined) {
    if (!optionalCapabilities.includes('warp.selection-mask')) optionalCapabilities.push('warp.selection-mask')
  }
  if (input.controlPoints.some((point) => point.weight !== undefined)) {
    if (!optionalCapabilities.includes('warp.control-weight')) optionalCapabilities.push('warp.control-weight')
  }

  const definition: LocalWarpDefinition = {
    sourceAssetId: input.sourceAssetId,
    sourceRevision: input.sourceRevision,
    documentId: input.documentId,
    ...(input.layerId !== undefined ? { layerId: input.layerId } : {}),
    ...(input.selectionRevision !== undefined ? { selectionRevision: input.selectionRevision } : {}),
    space: input.space,
    bounds: { ...input.bounds },
    columns: input.columns,
    rows: input.rows,
    controlPoints: input.controlPoints.map(normalizeControlPoint),
    interpolation: input.interpolation ?? 'bilinear-grid',
    edgeMode: input.edgeMode ?? 'clamp',
    influence: input.influence ?? 'mask',
    previewQuality: input.previewQuality ?? 'draft',
    renderQuality: input.renderQuality ?? 'high',
    ...(input.maskAssetId !== undefined ? { maskAssetId: input.maskAssetId } : {}),
    ...(input.selectionDefinition !== undefined ? { selectionDefinition: input.selectionDefinition } : {}),
    baseRevision: input.baseRevision,
    warpRevision: input.warpRevision ?? 0,
    algorithmVersion: input.algorithmVersion ?? WARP_ALGORITHM_VERSION,
    capabilities: {
      required: [...requiredCapabilities],
      optional: optionalCapabilities,
    },
  }
  return definition
}

function normalizeControlPoint(point: LocalWarpControlPointInput): LocalWarpControlPoint {
  return {
    id: point.id,
    column: point.column,
    row: point.row,
    source: { x: point.source.x, y: point.source.y },
    position: point.position
      ? { x: point.position.x, y: point.position.y }
      : { x: point.source.x, y: point.source.y },
    ...(point.pinned !== undefined ? { pinned: point.pinned } : {}),
    ...(point.locked !== undefined ? { locked: point.locked } : {}),
    ...(point.weight !== undefined ? { weight: point.weight } : {}),
  }
}

/**
 * 校验一份 `LocalWarpDefinition`（fail closed）。
 *
 * 返回 `{ ok: true, value }` 或 `{ ok: false, errors }`；`errors` 至少一条，
 * 顺序按检查阶段固定（字段 → 网格 → 控制点 → 能力），便于 UI 稳定展示。
 */
export function validateLocalWarpDefinition(value: unknown): LocalWarpValidationResult {
  const errors: LocalWarpError[] = []
  const push = (code: LocalWarpErrorCode, path: string, message: string): void => {
    errors.push({ code, path, message })
  }

  if (!isRecord(value)) {
    push('invalid-type', '', '局部变形定义必须是对象')
    return { ok: false, errors }
  }

  const definition = value as Partial<LocalWarpDefinition>

  // ---- 1. 身份与 revision ----
  requireString(definition.documentId, 'documentId', push)
  requireString(definition.sourceAssetId, 'sourceAssetId', push)
  requireString(definition.sourceRevision, 'sourceRevision', push)
  requireString(definition.baseRevision, 'baseRevision', push)
  optionalString(definition.layerId, 'layerId', push)
  optionalString(definition.selectionRevision, 'selectionRevision', push)

  // ---- 2. 坐标空间 ----
  const space = definition.space
  if (space === undefined) {
    push('missing-field', 'space', '缺少坐标空间 space')
  } else if (!isOneOf(space, KNOWN_SPACES)) {
    push('invalid-type', 'space', `未知坐标空间：${String(space)}`)
  }

  // ---- 3. 网格尺寸与 bounds ----
  const columns = definition.columns
  const rows = definition.rows
  const columnsValid = requirePositiveInteger(columns, 'columns', push)
  const rowsValid = requirePositiveInteger(rows, 'rows', push)
  if (columnsValid && !(columns! >= WARP_GRID_MIN_DIVISIONS + 1)) {
    push('grid-too-small', 'columns', `网格列数至少为 ${WARP_GRID_MIN_DIVISIONS + 1}`)
  }
  if (rowsValid && !(rows! >= WARP_GRID_MIN_DIVISIONS + 1)) {
    push('grid-too-small', 'rows', `网格行数至少为 ${WARP_GRID_MIN_DIVISIONS + 1}`)
  }
  if (columnsValid && columns! > WARP_GRID_MAX_COLUMNS) {
    push('grid-too-large', 'columns', `网格列数不得超过 ${WARP_GRID_MAX_COLUMNS}`)
  }
  if (rowsValid && rows! > WARP_GRID_MAX_ROWS) {
    push('grid-too-large', 'rows', `网格行数不得超过 ${WARP_GRID_MAX_ROWS}`)
  }

  const bounds = definition.bounds
  if (bounds === undefined) {
    push('missing-field', 'bounds', '缺少网格矩形 bounds')
  } else if (!isFiniteRect(bounds)) {
    push('invalid-number', 'bounds', '网格矩形必须是有限数值，且宽高为正')
  }

  // ---- 4. 控制点 ----
  const controlPoints = definition.controlPoints
  if (controlPoints === undefined) {
    push('missing-field', 'controlPoints', '缺少控制点数组 controlPoints')
  } else if (!Array.isArray(controlPoints)) {
    push('invalid-type', 'controlPoints', '控制点必须是数组')
  } else {
    validateControlPoints(controlPoints, columns, rows, bounds, push)
  }

  // ---- 5. 算法 / 边界 / 质量 / 能力 ----
  const interpolation = definition.interpolation
  if (interpolation === undefined) {
    push('missing-field', 'interpolation', '缺少插值算法 interpolation')
  } else if (!isOneOf(interpolation, IMPLEMENTED_INTERPOLATIONS)) {
    push(
      'unsupported-interpolation',
      'interpolation',
      `WARP-01 只实现 bilinear-grid；${String(interpolation)} 为预留扩展位`,
    )
  }

  if (definition.edgeMode === undefined) {
    push('missing-field', 'edgeMode', '缺少网格边界模式 edgeMode')
  } else if (!isOneOf(definition.edgeMode, KNOWN_EDGE_MODES)) {
    push('invalid-edge-mode', 'edgeMode', `未知边界模式：${String(definition.edgeMode)}`)
  }

  if (definition.influence === undefined) {
    push('missing-field', 'influence', '缺少影响范围语义 influence')
  } else if (!isOneOf(definition.influence, KNOWN_INFLUENCES)) {
    push('invalid-influence', 'influence', `未知影响范围语义：${String(definition.influence)}`)
  }

  if (definition.previewQuality === undefined) {
    push('missing-field', 'previewQuality', '缺少预览质量 previewQuality')
  } else if (!isOneOf(definition.previewQuality, LOCAL_WARP_QUALITIES)) {
    push('invalid-quality', 'previewQuality', `未知质量档位：${String(definition.previewQuality)}`)
  }
  if (definition.renderQuality === undefined) {
    push('missing-field', 'renderQuality', '缺少渲染质量 renderQuality')
  } else if (!isOneOf(definition.renderQuality, LOCAL_WARP_QUALITIES)) {
    push('invalid-quality', 'renderQuality', `未知质量档位：${String(definition.renderQuality)}`)
  }

  optionalString(definition.maskAssetId, 'maskAssetId', push)

  if (definition.algorithmVersion === undefined) {
    push('missing-field', 'algorithmVersion', '缺少算法版本 algorithmVersion')
  } else if (definition.algorithmVersion !== WARP_ALGORITHM_VERSION) {
    push('invalid-number', 'algorithmVersion', `算法版本不匹配：期望 ${WARP_ALGORITHM_VERSION}`)
  }

  if (definition.warpRevision === undefined) {
    push('missing-field', 'warpRevision', '缺少 warpRevision')
  } else if (!Number.isInteger(definition.warpRevision) || definition.warpRevision < 0) {
    push('invalid-number', 'warpRevision', 'warpRevision 必须是非负整数')
  }

  validateCapabilities(definition.capabilities, push)

  // ---- 6. 坐标空间联动约束 ----
  if (space === 'document-selection') {
    if (isBlank(definition.selectionRevision)) {
      push('selection-required', 'selectionRevision', 'document-selection 空间必须绑定 selectionRevision')
    }
    if (isBlank(definition.maskAssetId) && definition.selectionDefinition === undefined) {
      push('selection-required', 'maskAssetId', 'document-selection 空间必须提供 maskAssetId 或 selectionDefinition')
    }
    const influence = definition.influence
    if (influence !== undefined && isOneOf(influence, KNOWN_INFLUENCES) && influence !== 'mask') {
      // document-selection 空间的意义就是「只改选区内的像素」，对比 warp-bounds 会静默越界改写。
      push('selection-required', 'influence', 'document-selection 空间必须使用 influence = mask')
    }
  }

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, value: definition as LocalWarpDefinition }
}

/** 便捷判定：定义是否通过校验。 */
export function isValidLocalWarpDefinition(value: unknown): value is LocalWarpDefinition {
  return validateLocalWarpDefinition(value).ok
}

/** 收集错误码（去重、保持出现顺序），便于 UI 决定展示哪条提示。 */
export function collectLocalWarpErrorCodes(result: LocalWarpValidationResult): LocalWarpErrorCode[] {
  if (result.ok) return []
  const codes: LocalWarpErrorCode[] = []
  for (const error of result.errors) {
    if (!codes.includes(error.code)) codes.push(error.code)
  }
  return codes
}

function validateControlPoints(
  controlPoints: readonly unknown[],
  columns: number | undefined,
  rows: number | undefined,
  bounds: LocalWarpRect | undefined,
  push: (code: LocalWarpErrorCode, path: string, message: string) => void,
): void {
  const seenIds = new Set<string>()
  const seenSlots = new Set<string>()

  controlPoints.forEach((raw, index) => {
    const path = `controlPoints[${index}]`
    if (!isRecord(raw)) {
      push('invalid-type', path, '控制点必须是对象')
      return
    }
    const point = raw as Partial<LocalWarpControlPoint>

    if (isBlank(point.id)) {
      push('missing-field', `${path}.id`, '控制点缺少稳定 ID')
    } else if (seenIds.has(point.id!)) {
      push('duplicate-control-point-id', `${path}.id`, `控制点 ID 重复：${point.id}`)
    } else {
      seenIds.add(point.id!)
    }

    const columnValid = Number.isInteger(point.column)
    const rowValid = Number.isInteger(point.row)
    if (!columnValid || !rowValid) {
      push('invalid-number', `${path}.column`, '控制点 column/row 必须是整数')
    } else {
      if (point.column! < 0 || point.column! >= (columns ?? 0)) {
        push('control-point-out-of-grid', `${path}.column`, `控制点 column 超出 [0, ${(columns ?? 0) - 1}]`)
      }
      if (point.row! < 0 || point.row! >= (rows ?? 0)) {
        push('control-point-out-of-grid', `${path}.row`, `控制点 row 超出 [0, ${(rows ?? 0) - 1}]`)
      }
      const slot = `${point.column}:${point.row}`
      const columnInGrid = point.column! >= 0 && point.column! < (columns ?? 0)
      const rowInGrid = point.row! >= 0 && point.row! < (rows ?? 0)
      // 越界下标已经由 control-point-out-of-grid 报错，不再参与槽位去重，
      // 否则会把「越界」误报成「节点缺失」。
      if (columnInGrid && rowInGrid) {
        if (seenSlots.has(slot)) {
          push('invalid-topology', `${path}.column`, `网格节点 (${slot}) 存在多个控制点`)
        } else {
          seenSlots.add(slot)
        }
      }
    }

    if (!isRecord(point.source) || !isFinitePoint(point.source)) {
      push('invalid-number', `${path}.source`, '控制点源坐标必须是有限数值')
    } else if (bounds && isFiniteRect(bounds) && !pointInRect(point.source, bounds)) {
      push('control-point-outside-source', `${path}.source`, '控制点源坐标必须落在网格矩形内')
    }

    if (point.position === undefined) {
      push('missing-field', `${path}.position`, '控制点缺少当前坐标 position')
    } else if (!isRecord(point.position) || !isFinitePoint(point.position)) {
      push('invalid-number', `${path}.position`, '控制点当前坐标必须是有限数值')
    }

    if (point.weight !== undefined) {
      if (typeof point.weight !== 'number' || !Number.isFinite(point.weight) || point.weight < 0 || point.weight > 1) {
        push('invalid-number', `${path}.weight`, '控制点权重必须在 [0, 1] 内')
      }
    }
    if (point.pinned !== undefined && typeof point.pinned !== 'boolean') {
      push('invalid-type', `${path}.pinned`, 'pinned 必须是布尔值')
    }
    if (point.locked !== undefined && typeof point.locked !== 'boolean') {
      push('invalid-type', `${path}.locked`, 'locked 必须是布尔值')
    }
  })

  if (columns === undefined || rows === undefined) return
  if (!Number.isInteger(columns) || !Number.isInteger(rows) || columns <= 0 || rows <= 0) return

  const expected = columns * rows
  if (controlPoints.length !== expected) {
    push(
      'invalid-topology',
      'controlPoints',
      `控制点数量必须等于 columns × rows = ${expected}，实际 ${controlPoints.length}`,
    )
    return
  }
  // 数量对、节点唯一 → 必然全覆盖；这里仍做一次显式检查，避免未来放宽去重时静默漏点。
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      if (!seenSlots.has(`${column}:${row}`)) {
        push('control-point-missing', 'controlPoints', `缺少网格节点 (${column},${row}) 的控制点`)
      }
    }
  }
}

function validateCapabilities(
  capabilities: unknown,
  push: (code: LocalWarpErrorCode, path: string, message: string) => void,
): void {
  if (!isRecord(capabilities)) {
    push('missing-field', 'capabilities', '缺少能力标识 capabilities')
    return
  }
  const required = capabilities.required
  const optional = capabilities.optional
  if (!isStringArray(required)) {
    push('invalid-type', 'capabilities.required', 'capabilities.required 必须是字符串数组')
  }
  if (!isStringArray(optional)) {
    push('invalid-type', 'capabilities.optional', 'capabilities.optional 必须是字符串数组')
  }
  if (isStringArray(required)) {
    for (const capability of required) {
      if (!WARP_REQUIRED_CAPABILITIES.includes(capability)) {
        push('unsupported-capability', 'capabilities.required', `不支持必需能力：${capability}`)
      }
    }
  }
  // 可选能力：未知能力允许透传（消费方按已知能力降级），已知能力不做额外校验，因此不产生错误。
}

// ---- 基础判定 ----

function requireString(
  value: unknown,
  path: string,
  push: (code: LocalWarpErrorCode, path: string, message: string) => void,
): void {
  if (value === undefined) {
    push('missing-field', path, `缺少必填字段 ${path}`)
  } else if (typeof value !== 'string') {
    push('invalid-type', path, `${path} 必须是字符串`)
  } else if (value.trim() === '') {
    push('invalid-revision', path, `${path} 不能为空字符串`)
  }
}

function optionalString(
  value: unknown,
  path: string,
  push: (code: LocalWarpErrorCode, path: string, message: string) => void,
): void {
  if (value === undefined || value === null) return
  if (typeof value !== 'string') {
    push('invalid-type', path, `${path} 必须是字符串`)
  } else if (value.trim() === '') {
    push('invalid-revision', path, `${path} 不能为空字符串`)
  }
}

function requirePositiveInteger(
  value: unknown,
  path: string,
  push: (code: LocalWarpErrorCode, path: string, message: string) => void,
): boolean {
  if (value === undefined) {
    push('missing-field', path, `缺少必填字段 ${path}`)
    return false
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    push('invalid-number', path, `${path} 必须是正整数`)
    return false
  }
  return true
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim() !== '')
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
}

function isFinitePoint(point: unknown): point is LocalWarpPoint {
  return isRecord(point) && Number.isFinite(point.x) && Number.isFinite(point.y)
}

function isFiniteRect(rect: unknown): rect is LocalWarpRect {
  return isRecord(rect)
    && Number.isFinite(rect.x)
    && Number.isFinite(rect.y)
    && Number.isFinite(rect.width)
    && Number.isFinite(rect.height)
    && rect.width > 0
    && rect.height > 0
}

/** 闭区间判定：落在 `[x, x+width] × [y, y+height]`（含边界）。 */
function pointInRect(point: LocalWarpPoint, rect: LocalWarpRect): boolean {
  return point.x >= rect.x
    && point.x <= rect.x + rect.width
    && point.y >= rect.y
    && point.y <= rect.y + rect.height
}

function isBlank(value: string | undefined): boolean {
  return value === undefined || value.trim() === ''
}