/**
 * 贴图草稿会话（TEX-01）。
 *
 * 与 Local Warp 同一套纪律（见 `scoped-history.md`）：
 * - 进入时捕获基线，创建草稿，**不新增主 History**；
 * - 编辑只改草稿，推进 `textureRevisionNumber`，用于丢弃迟到结果；
 * - 确认前校验基线与目标未变；确认产生**一笔**主 History；无净变化不新增；
 * - 取消丢弃草稿、返回进入时基线，**不影响主 redo**。
 *
 * 纯 reducer：不触碰 React / DOM / Processor。
 */

import type {
  LocalWarpPoint,
  TextureDraftDefinition,
  TextureMeshTransform,
  TexturePlaneTransform,
  TextureQuad,
} from '../../core/index.js'
import {
  TEXTURE_MESH_MAX_COLUMNS,
  TEXTURE_MESH_MAX_ROWS,
  TEXTURE_MESH_MIN_COLUMNS,
  TEXTURE_MESH_MIN_ROWS,
  validateTextureDefinition,
} from '../../core/index.js'

/** 会话状态。 */
export type TextureSessionStatus = 'idle' | 'editing' | 'applying' | 'applied'

/** 会话身份：确认前必须全部未变。 */
export interface TextureSessionIdentity {
  readonly documentId: string
  readonly layerId: string
  readonly sourceAssetId: string
  readonly sourceRevision: string
  readonly textureAssetId: string
  readonly textureRevision: string
  readonly baseRevision: string
}

export interface TextureSessionState {
  readonly status: TextureSessionStatus
  readonly identity: TextureSessionIdentity | null
  readonly draft: TextureDraftDefinition | null
  /** 进入草稿时的定义快照，用于判定"是否有净变化"。 */
  readonly baseline: TextureDraftDefinition | null
  readonly noticeKey: string | null
}

export const initialTextureSessionState: TextureSessionState = {
  status: 'idle',
  identity: null,
  draft: null,
  baseline: null,
  noticeKey: null,
}

export type TextureSessionAction =
  | { readonly type: 'begin'; readonly identity: TextureSessionIdentity; readonly draft: TextureDraftDefinition }
  | { readonly type: 'setProjection'; readonly projection: 'plane' | 'quad' | 'mesh' }
  /** 直接替换网格（整体平移 / 切换行列时使用）。 */
  | { readonly type: 'setMesh'; readonly mesh: TextureMeshTransform }
  /** 拖动单个网格顶点。 */
  | { readonly type: 'moveMeshPoint'; readonly index: number; readonly position: LocalWarpPoint }
  /** 改变网格行列密度（按比例重采样现有形状）。 */
  | { readonly type: 'setMeshGridSize'; readonly columns: number; readonly rows: number }
  | { readonly type: 'setPlane'; readonly plane: TexturePlaneTransform }
  | { readonly type: 'setQuad'; readonly quad: TextureQuad }
  | { readonly type: 'moveQuadCorner'; readonly corner: keyof TextureQuad; readonly position: LocalWarpPoint }
  | { readonly type: 'setOpacity'; readonly opacity: number }
  | { readonly type: 'setBlendMode'; readonly blendMode: TextureDraftDefinition['blendMode'] }
  /**
   * 设置遮挡 Mask。`undefined` 表示取消遮挡（整图可贴）。
   *
   * 遮挡语义：覆盖率 0 的像素**逐字节不变**，由 Rust 侧保证（见 `texture.rs`）。
   */
  | { readonly type: 'setMaskAsset'; readonly maskAssetId: string | undefined }
  | { readonly type: 'reset' }
  | { readonly type: 'beginApply' }
  | { readonly type: 'applied' }
  | { readonly type: 'applyFailed'; readonly noticeKey: string }
  | { readonly type: 'cancel' }
  | { readonly type: 'notice'; readonly noticeKey: string | null }
  | { readonly type: 'targetChanged' }

/** 推进草稿修订号并替换定义。 */
function withDraft(state: TextureSessionState, draft: TextureDraftDefinition): TextureSessionState {
  if (state.status !== 'editing') return state
  // 校验失败**不**写入草稿：非法几何必须在提交前就被挡住，而不是等渲染时出黑块。
  if (!validateTextureDefinition(draft).ok) return state
  return { ...state, draft: { ...draft, textureRevisionNumber: (state.draft?.textureRevisionNumber ?? 0) + 1 }, noticeKey: null }
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return value < 0 ? 0 : value > 1 ? 1 : value
}

export function textureSessionReducer(state: TextureSessionState, action: TextureSessionAction): TextureSessionState {
  switch (action.type) {
    case 'begin':
      return {
        status: 'editing',
        identity: action.identity,
        draft: action.draft,
        baseline: action.draft,
        noticeKey: null,
      }

    case 'setProjection': {
      if (!state.draft) return state
      // 切到 quad 时若没有四角，用当前平面矩形推导一个（保证切换总是可用）。
      const quad = state.draft.quad ?? planeToQuad(state.draft)
      const plane = state.draft.plane ?? defaultValueForPlane(state.draft)
      // 切到 mesh 时若没有网格，用当前四角展开成 3×3 网格（保持形状不变）。
      const mesh = state.draft.mesh ?? quadToMesh(quad, 3, 3)
      return withDraft(state, {
        ...state.draft,
        projection: action.projection,
        ...(action.projection === 'quad' ? { quad } : {}),
        ...(action.projection === 'plane' ? { plane } : {}),
        ...(action.projection === 'mesh' ? { mesh } : {}),
      })
    }

    case 'setMesh':
      if (!state.draft) return state
      return withDraft(state, { ...state.draft, projection: 'mesh', mesh: action.mesh })

    case 'moveMeshPoint': {
      if (!state.draft?.mesh) return state
      if (!Number.isFinite(action.position.x) || !Number.isFinite(action.position.y)) return state
      const { columns, points } = state.draft.mesh
      const index = action.index
      if (!Number.isSafeInteger(index) || index < 0 || index >= points.length) return state
      const next = points.map((point, current) => (current === index ? { ...action.position } : point))
      return withDraft(state, {
        ...state.draft,
        projection: 'mesh',
        mesh: { ...state.draft.mesh, points: next },
      })
    }

    case 'setMeshGridSize': {
      if (!state.draft?.mesh) return state
      const next = resampleMesh(state.draft.mesh, action.columns, action.rows)
      if (!next) return state
      return withDraft(state, { ...state.draft, projection: 'mesh', mesh: next })
    }

    case 'setPlane': {
      if (!state.draft) return state
      // 旋转角归一化到 (-180, 180]：拖动旋转柄会持续累加，不归一化会得到 4373 这类数值。
      const normalized: TexturePlaneTransform = {
        ...action.plane,
        rotation: normalizeDegrees(action.plane.rotation),
      }
      return withDraft(state, { ...state.draft, projection: 'plane', plane: normalized })
    }

    case 'setQuad': {
      if (!state.draft) return state
      return withDraft(state, { ...state.draft, projection: 'quad', quad: action.quad })
    }

    case 'moveQuadCorner': {
      if (!state.draft?.quad) return state
      if (!Number.isFinite(action.position.x) || !Number.isFinite(action.position.y)) return state
      return withDraft(state, {
        ...state.draft,
        projection: 'quad',
        quad: { ...state.draft.quad, [action.corner]: { ...action.position } },
      })
    }

    case 'setOpacity':
      if (!state.draft) return state
      return withDraft(state, { ...state.draft, opacity: clamp01(action.opacity) })

    case 'setBlendMode':
      if (!state.draft) return state
      return withDraft(state, { ...state.draft, blendMode: action.blendMode })

    case 'setMaskAsset':
      if (!state.draft) return state
      return withDraft(state, {
        ...state.draft,
        ...(action.maskAssetId ? { maskAssetId: action.maskAssetId } : { maskAssetId: undefined }),
      })

    case 'reset':
      // 重置回进入时的基线定义（保留会话与身份）。
      if (state.status !== 'editing' || !state.baseline) return state
      return { ...state, draft: { ...state.baseline, textureRevisionNumber: (state.draft?.textureRevisionNumber ?? 0) + 1 } }

    case 'beginApply':
      if (state.status !== 'editing' || !state.draft) return state
      return { ...state, status: 'applying', noticeKey: null }

    case 'applied':
      return { ...state, status: 'applied', draft: null, baseline: null, identity: null, noticeKey: null }

    case 'applyFailed':
      // 失败保留草稿，用户不必重做。
      return { ...state, status: 'editing', noticeKey: action.noticeKey }

    case 'cancel':
      return initialTextureSessionState

    case 'notice':
      return { ...state, noticeKey: action.noticeKey }

    case 'targetChanged':
      return state.status === 'idle' ? state : initialTextureSessionState

    default:
      return state
  }
}

/** 由平面参数推导四角（用于 plane → quad 的切换）。 */
/**
 * 把四角展开成 `columns × rows` 网格（用于从 quad 切换到 mesh）。
 *
 * 顶点在四角之间做**双线性插值**，因此切换后形状与四角完全一致——
 * 用户不会看到纹理突然变形。
 */
export function quadToMesh(quad: TextureQuad, columns: number, rows: number): TextureMeshTransform {
  const points: LocalWarpPoint[] = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const u = columns === 1 ? 0 : column / (columns - 1)
      const v = rows === 1 ? 0 : row / (rows - 1)
      points.push({
        x: (1 - u) * (1 - v) * quad.topLeft.x + u * (1 - v) * quad.topRight.x
          + u * v * quad.bottomRight.x + (1 - u) * v * quad.bottomLeft.x,
        y: (1 - u) * (1 - v) * quad.topLeft.y + u * (1 - v) * quad.topRight.y
          + u * v * quad.bottomRight.y + (1 - u) * v * quad.bottomLeft.y,
      })
    }
  }
  return { columns, rows, points }
}

/**
 * 按新的行列数重采样网格。
 *
 * 用**双线性取样**读取旧网格（而不是丢弃已做的变形），因此用户调整密度时
 * 形状基本保持，只是控制点更密/更疏。
 * 行列数越界或旧网格无效时返回 `undefined`，由调用方忽略这次变更。
 */
export function resampleMesh(
  mesh: TextureMeshTransform,
  columns: number,
  rows: number,
): TextureMeshTransform | undefined {
  if (!Number.isSafeInteger(columns) || !Number.isSafeInteger(rows)) return undefined
  if (columns < TEXTURE_MESH_MIN_COLUMNS || rows < TEXTURE_MESH_MIN_ROWS) return undefined
  if (columns > TEXTURE_MESH_MAX_COLUMNS || rows > TEXTURE_MESH_MAX_ROWS) return undefined
  const points: LocalWarpPoint[] = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const u = column / (columns - 1)
      const v = row / (rows - 1)
      points.push(sampleMeshPoint(mesh, u, v))
    }
  }
  return { columns, rows, points }
}

/** 在网格上按归一化 `(u, v)` 双线性取样一个目标点。 */
function sampleMeshPoint(mesh: TextureMeshTransform, u: number, v: number): LocalWarpPoint {
  const cx = Math.min(mesh.columns - 1, Math.max(0, u * (mesh.columns - 1)))
  const cy = Math.min(mesh.rows - 1, Math.max(0, v * (mesh.rows - 1)))
  const x0 = Math.min(mesh.columns - 2, Math.floor(cx))
  const y0 = Math.min(mesh.rows - 2, Math.floor(cy))
  const fx = cx - x0
  const fy = cy - y0
  const p00 = mesh.points[y0 * mesh.columns + x0]!
  const p10 = mesh.points[y0 * mesh.columns + x0 + 1]!
  const p01 = mesh.points[(y0 + 1) * mesh.columns + x0]!
  const p11 = mesh.points[(y0 + 1) * mesh.columns + x0 + 1]!
  return {
    x: (1 - fx) * (1 - fy) * p00.x + fx * (1 - fy) * p10.x + fx * fy * p11.x + (1 - fx) * fy * p01.x,
    y: (1 - fx) * (1 - fy) * p00.y + fx * (1 - fy) * p10.y + fx * fy * p11.y + (1 - fx) * fy * p01.y,
  }
}

export function planeToQuad(definition: TextureDraftDefinition): TextureQuad {
  const plane = definition.plane ?? defaultValueForPlane(definition)
  const { width, height } = definition.textureSize
  const sx = width * plane.scale.x
  const sy = height * plane.scale.y
  // `rotation` 的单位是**度**（UI 与草稿都按度），必须换算成弧度。
  // 早先直接把它传给 Math.cos，导致 90° 被当作 90 弧度，画面乱转并出现 4373 这种数值。
  const radians = (plane.rotation * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  // **绕中心旋转**，与 `createPlaneMatrix` 完全一致。
  // 早先绕左上角旋转：外框与纹理用了不同的轴心，转动时两者分离，看起来"外框转、纹理不转"。
  const cx = sx / 2
  const cy = sy / 2
  const rotate = (x: number, y: number): LocalWarpPoint => {
    const dx = x - cx
    const dy = y - cy
    return {
      x: plane.offset.x + cx + dx * cos - dy * sin,
      y: plane.offset.y + cy + dx * sin + dy * cos,
    }
  }
  return {
    topLeft: rotate(0, 0),
    topRight: rotate(sx, 0),
    bottomRight: rotate(sx, sy),
    bottomLeft: rotate(0, sy),
  }
}

function defaultValueForPlane(definition: TextureDraftDefinition): TexturePlaneTransform {
  return {
    offset: { x: definition.bounds.x, y: definition.bounds.y },
    scale: {
      // 默认把纹理铺满目标区域。
      x: definition.textureSize.width > 0 ? definition.bounds.width / definition.textureSize.width : 1,
      y: definition.textureSize.height > 0 ? definition.bounds.height / definition.textureSize.height : 1,
    },
    rotation: 0,
  }
}

/** 异步合成结果是否仍属于当前草稿。 */
export interface TextureResultRequest {
  readonly documentId: string
  readonly layerId: string
  readonly textureAssetId: string
  readonly textureRevisionNumber: number
  readonly algorithmVersion: number
}

export function isTextureResultFresh(state: TextureSessionState, request: TextureResultRequest): boolean {
  if (state.status !== 'editing' || !state.draft || !state.identity) return false
  const { identity, draft } = state
  return identity.documentId === request.documentId
    && identity.layerId === request.layerId
    && identity.textureAssetId === request.textureAssetId
    && draft.textureRevisionNumber === request.textureRevisionNumber
    && draft.algorithmVersion === request.algorithmVersion
}

/** 草稿相对基线是否有净变化。 */
export function hasTextureChange(state: TextureSessionState): boolean {
  if (state.status !== 'editing' || !state.draft || !state.baseline) return false
  const draft = state.draft
  const base = state.baseline
  if (draft.projection !== base.projection) return true
  if (Math.abs(draft.opacity - base.opacity) > 1e-9) return true
  if (draft.blendMode !== base.blendMode) return true
  // 遮挡 Mask 是可感知的参数变化：漏掉它会导致"改了遮挡却不允许应用"。
  if ((draft.maskAssetId ?? '') !== (base.maskAssetId ?? '')) return true
  if (draft.projection === 'quad') {
    return !sameQuad(draft.quad, base.quad)
  }
  return !samePlane(draft.plane, base.plane)
}

function samePoint(a: LocalWarpPoint | undefined, b: LocalWarpPoint | undefined): boolean {
  if (!a || !b) return a === b
  return Math.abs(a.x - b.x) <= 1e-9 && Math.abs(a.y - b.y) <= 1e-9
}

function samePlane(a: TexturePlaneTransform | undefined, b: TexturePlaneTransform | undefined): boolean {
  if (!a || !b) return a === b
  return samePoint(a.offset, b.offset) && samePoint(a.scale, b.scale) && Math.abs(a.rotation - b.rotation) <= 1e-9
}

function sameQuad(a: TextureQuad | undefined, b: TextureQuad | undefined): boolean {
  if (!a || !b) return a === b
  return samePoint(a.topLeft, b.topLeft) && samePoint(a.topRight, b.topRight)
    && samePoint(a.bottomRight, b.bottomRight) && samePoint(a.bottomLeft, b.bottomLeft)
}

/** 把角度归一化到 (-180, 180]，避免无限累加。 */
function normalizeDegrees(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0
  let value = degrees % 360
  if (value > 180) value -= 360
  if (value <= -180) value += 360
  // 收敛到 2 位小数，避免浮点噪声（如 89.99999999）。
  return Math.round(value * 100) / 100
}
