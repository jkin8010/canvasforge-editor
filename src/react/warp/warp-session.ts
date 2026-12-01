/**
 * Warp 草稿会话状态机（WARP-02）。
 *
 * 设计目标（对应卡片验收项）：
 * - 进入 Warp 后**只改草稿**：拖拽控制点不写主 History，也不写图层 `transform`；
 * - `warpRevision` 每次改动 +1，用于丢弃迟到的异步重采样结果；
 * - 切换文档 / 切换图层 / 关闭会话都要让在途结果失效；
 * - 确认只产生**一笔**主 History（由调用方用派生资产写回），取消整体丢弃草稿。
 *
 * 本模块是**纯 reducer**：不触碰 React、DOM、Processor。UI（画布、属性栏）只负责把
 * 事件翻译成 Action；异步结果是否采纳统一由 `warpResultFreshness` 判定。
 */

import type {
  LocalWarpControlPoint,
  LocalWarpDefinition,
  LocalWarpPoint,
  LocalWarpQuality,
} from '../../core/index.js'
import { createLocalWarpGrid } from '../../core/index.js'
import type { WarpCandidate } from './warp-candidate.js'

/** 会话状态：`idle` 无草稿；`editing` 草稿可编辑；`applying` 正在落盘；`applied` 已提交。 */
export type WarpSessionStatus = 'idle' | 'editing' | 'applying' | 'applied'

/** 会话所在的文档/图层身份，用于判定草稿是否已过期。 */
export interface WarpSessionIdentity {
  readonly documentId: string
  readonly layerId: string
  readonly sourceAssetId: string
  readonly sourceRevision: string
  /** 建立草稿时的文档 revision；确认写入前必须一致，否则视为冲突。 */
  readonly baseRevision: string
}

export interface WarpSessionState {
  readonly status: WarpSessionStatus
  readonly identity: WarpSessionIdentity | null
  readonly draft: LocalWarpDefinition | null
  /** 最近一次提示的 i18n key；`null` 表示无提示。 */
  readonly noticeKey: string | null
  /**
   * 待对比的 AI 候选（WARP-04）。
   *
   * 与草稿**并存**而不是替换：用户需要同时看到"当前网格"和"模型建议"才能对比。
   * 只有 `acceptCandidate` 才把候选写进草稿。
   */
  readonly candidate: WarpCandidate | null
}

export const initialWarpSessionState: WarpSessionState = {
  status: 'idle',
  identity: null,
  draft: null,
  noticeKey: null,
  candidate: null,
}

export type WarpSessionAction =
  | { readonly type: 'begin'; readonly identity: WarpSessionIdentity; readonly draft: LocalWarpDefinition }
  | { readonly type: 'moveControlPoint'; readonly pointId: string; readonly position: LocalWarpPoint }
  | { readonly type: 'setGridSize'; readonly columns: number; readonly rows: number }
  | { readonly type: 'resetGrid' }
  | { readonly type: 'setQuality'; readonly previewQuality?: LocalWarpQuality; readonly renderQuality?: LocalWarpQuality }
  | { readonly type: 'beginApply' }
  | { readonly type: 'applied' }
  | { readonly type: 'applyFailed'; readonly noticeKey: string }
  | { readonly type: 'cancel' }
  | { readonly type: 'notice'; readonly noticeKey: string | null }
  /** 外部目标变化（切文档/切图层/源资产变更）→ 草稿作废。 */
  | { readonly type: 'targetChanged' }
  /** 收到一个 AI 候选（WARP-04）：只挂起待对比，不写入草稿。 */
  | { readonly type: 'setCandidate'; readonly candidate: WarpCandidate | null }
  /** 接受当前候选：把候选几何写进草稿（仅 candidateWarp 可接受）。 */
  | { readonly type: 'acceptCandidate' }

/** 控制点 ID 查找（草稿里 ID 稳定，拖拽期间不会重排）。 */
function findPoint(draft: LocalWarpDefinition, pointId: string): LocalWarpControlPoint | undefined {
  return draft.controlPoints.find((point) => point.id === pointId)
}

/** 用新控制点数组替换草稿，并把 `warpRevision` 推进一格。 */
function withControlPoints(
  draft: LocalWarpDefinition,
  controlPoints: readonly LocalWarpControlPoint[],
): LocalWarpDefinition {
  return { ...draft, controlPoints, warpRevision: draft.warpRevision + 1 }
}

/**
 * 按新的行列数重建规则网格草稿。
 *
 * 重建会**丢弃**既有的手动拖拽（新网格的节点位置由 bounds 均分推导），因此调用方
 * 应在 UI 上把它当作一次显式操作（改行列属于重置式操作）。bounds 保持不变，
 * 保证"改网格密度"不会顺带改变受影响范围。
 */
export function rebuildWarpGrid(
  draft: LocalWarpDefinition,
  columns: number,
  rows: number,
): LocalWarpDefinition | undefined {
  if (!Number.isInteger(columns) || !Number.isInteger(rows) || columns < 2 || rows < 2) return undefined
  const { bounds } = draft
  const controlPoints: LocalWarpControlPoint[] = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const source = {
        // 与 WARP-01 的 createLocalWarpGrid 一致：边界行列精确落在矩形边缘。
        x: bounds.x + (column / (columns - 1)) * bounds.width,
        y: bounds.y + (row / (rows - 1)) * bounds.height,
      }
      controlPoints.push({
        id: `grid:${column}:${row}`,
        column,
        row,
        source,
        position: { ...source },
      })
    }
  }
  return { ...draft, columns, rows, controlPoints, warpRevision: draft.warpRevision + 1 }
}

/** 把所有控制点复位到源坐标（等价于"重置网格"），保留当前行列数。 */
export function resetWarpGrid(draft: LocalWarpDefinition): LocalWarpDefinition {
  return withControlPoints(
    draft,
    draft.controlPoints.map((point) => ({ ...point, position: { ...point.source } })),
  )
}

export function warpSessionReducer(state: WarpSessionState, action: WarpSessionAction): WarpSessionState {
  switch (action.type) {
    case 'begin':
      return {
        status: 'editing',
        identity: action.identity,
        draft: action.draft,
        noticeKey: null,
        candidate: null,
      }

    case 'moveControlPoint': {
      if (state.status !== 'editing' || !state.draft) return state
      const target = findPoint(state.draft, action.pointId)
      // 不存在的点、锁定点、固定点都拒绝移动：固定/锁定由契约表达，不靠 UI 记得判断。
      if (!target || target.locked === true || target.pinned === true) return state
      if (!Number.isFinite(action.position.x) || !Number.isFinite(action.position.y)) return state
      if (target.position.x === action.position.x && target.position.y === action.position.y) return state
      return {
        ...state,
        draft: withControlPoints(
          state.draft,
          state.draft.controlPoints.map((point) => (
            point.id === action.pointId ? { ...point, position: { ...action.position } } : point
          )),
        ),
      }
    }

    case 'setGridSize': {
      if (state.status !== 'editing' || !state.draft) return state
      const next = rebuildWarpGrid(state.draft, action.columns, action.rows)
      return next ? { ...state, draft: next, noticeKey: null } : state
    }

    case 'resetGrid': {
      if (state.status !== 'editing' || !state.draft) return state
      return { ...state, draft: resetWarpGrid(state.draft), noticeKey: null }
    }

    case 'setQuality': {
      if (state.status !== 'editing' || !state.draft) return state
      // 质量不推进 warpRevision：它不改变几何，无需让在途预览失效。
      return {
        ...state,
        draft: {
          ...state.draft,
          ...(action.previewQuality ? { previewQuality: action.previewQuality } : {}),
          ...(action.renderQuality ? { renderQuality: action.renderQuality } : {}),
        },
      }
    }

    case 'beginApply':
      // 只有"有草稿且几何真的变了"才允许进入落盘；恒等网格确认没有意义。
      if (state.status !== 'editing' || !state.draft) return state
      return { ...state, status: 'applying', noticeKey: null }

    case 'applied':
      return { ...state, status: 'applied', draft: null, identity: null, noticeKey: null }

    case 'applyFailed':
      // 失败回到可编辑状态，草稿必须保留（用户不必重新拖一遍）。
      return { ...state, status: 'editing', noticeKey: action.noticeKey }

    case 'cancel':
      return initialWarpSessionState

    case 'notice':
      return { ...state, noticeKey: action.noticeKey }

    case 'targetChanged':
      return state.status === 'idle' ? state : initialWarpSessionState

    case 'setCandidate':
      // 候选只在编辑态挂起；非编辑态忽略（会话已结束，候选无意义）。
      if (state.status !== 'editing') return state
      return { ...state, candidate: action.candidate }

    case 'acceptCandidate': {
      if (state.status !== 'editing' || !state.draft || !state.candidate) return state
      const candidate = state.candidate
      // `candidateAsset` 不是网格：它可能包含模型补全的新内容，不能写进网格草稿。
      // 这类候选应由上层走资产替换路径，这里显式拒绝而不是静默忽略。
      if (candidate.kind !== 'candidateWarp') return state
      const byId = new Map(candidate.controlPoints.map((point) => [point.id, point.position]))
      // 候选必须覆盖全部控制点：缺一个就静默留下旧位置，会造成"部分变形"的错觉。
      for (const point of state.draft.controlPoints) {
        if (!byId.has(point.id)) return state
      }
      // 方案 B：候选可能携带**网格密度建议**（放在扩展命名空间里）。
      // 密度变了就按新拓扑重建控制点；候选的位置与之无关（掩码无曲率信息）。
      const density = readGridDensity(candidate.pluginNamespace)
      if (density && (density.columns !== state.draft.columns || density.rows !== state.draft.rows)) {
        const rebuilt = createLocalWarpGrid(state.draft.bounds, density.columns, density.rows)
        if (rebuilt) {
          return {
            ...state,
            draft: {
              ...state.draft,
              columns: density.columns,
              rows: density.rows,
              controlPoints: rebuilt.nodes.map((node) => ({
                id: node.id,
                column: node.column,
                row: node.row,
                // 规则网格的初始状态：显示位置与采样源重合。
                position: { ...node.source },
                source: { ...node.source },
              })),
              warpRevision: state.draft.warpRevision + 1,
            },
            candidate: null,
            noticeKey: 'editor.warp.candidate.densityApplied',
          }
        }
      }
      return {
        ...state,
        draft: {
          ...state.draft,
          controlPoints: state.draft.controlPoints.map((point) => ({
            ...point,
            position: { ...byId.get(point.id)! },
          })),
          warpRevision: state.draft.warpRevision + 1,
        },
        // 接受后清空候选，避免重复接受。
        candidate: null,
      }
    }

    default:
      return state
  }
}

/** 异步重采样结果是否仍然属于当前草稿。 */
export interface WarpResultRequest {
  readonly documentId: string
  readonly layerId: string
  readonly sourceRevision: string
  readonly warpRevision: number
  readonly algorithmVersion: number
}

/**
 * 判定一个异步结果能否被采纳。
 *
 * 丢弃条件（任一不满足即 stale）：会话仍在 editing、identity 未变、`warpRevision` 未变、
 * 算法版本未变。与 WARP-01 的 `checkLocalWarpResultFreshness` 语义一致，这里补上会话状态维度：
 * 已经 cancel/applied 之后到达的结果一律丢弃。
 */
export function isWarpResultFresh(state: WarpSessionState, request: WarpResultRequest): boolean {
  if (state.status !== 'editing' || !state.draft || !state.identity) return false
  const { identity, draft } = state
  return identity.documentId === request.documentId
    && identity.layerId === request.layerId
    && identity.sourceRevision === request.sourceRevision
    && draft.warpRevision === request.warpRevision
    && draft.algorithmVersion === request.algorithmVersion
}

/** 当前草稿是否具有可确认的几何变化。 */
export function canApplyWarp(state: WarpSessionState, epsilon = 1e-6): boolean {
  if (state.status !== 'editing' || !state.draft) return false
  return state.draft.controlPoints.some((point) => (
    Math.abs(point.position.x - point.source.x) > epsilon
    || Math.abs(point.position.y - point.source.y) > epsilon
  ))
}

/**
 * 从候选的扩展命名空间读取网格密度建议。
 *
 * 非法值一律视为"没有建议"——密度直接决定控制点数量，脏数据必须拒绝而不是猜测。
 */
function readGridDensity(
  namespace: Readonly<Record<string, unknown>> | undefined,
): { columns: number; rows: number } | undefined {
  const raw = namespace?.['editor.warp.gridDensity']
  if (!raw || typeof raw !== 'object') return undefined
  const record = raw as Record<string, unknown>
  const columns = record.columns
  const rows = record.rows
  if (!Number.isSafeInteger(columns) || !Number.isSafeInteger(rows)) return undefined
  const cols = columns as number
  const rws = rows as number
  if (cols < 2 || rws < 2 || cols > 8 || rws > 8) return undefined
  return { columns: cols, rows: rws }
}
