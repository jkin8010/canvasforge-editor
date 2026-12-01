import type { SelectionDefinition, SelectionOperation, SelectionRaster } from '../../core/selection/index.js'
import { DEFAULT_SELECTION_REFINEMENT, type SelectionRefinementParams } from '../../core/selection/selection-refinement.js'
import { checkSelectionResultFreshness, type SelectionComputeTarget } from '../../core/selection/selection-freshness.js'

/**
 * Selection Draft History（CUT-01C-2 设计要点 3；SEL-WASM-01 改为异步 processor 计算）。
 *
 * 语义（纯状态机，便于逐条断言；React 侧只是 `useReducer` 包一层）：
 *
 * - **预览**：`incoming` 只替换当前 draft 的"输入覆盖度"，**不产生任何 History 条目**；
 *   覆盖度每次都从 `baseCoverage + incomingCoverage + operation + refinement` **重算**，
 *   绝不在上一次预览结果上累计 ⇒ 软边 Add/Subtract 不会越叠越暗（`add(128,128)=128`）。
 * - **异步计算（SEL-WASM-01）**：本 reducer **不再调用冻结契约的 TS 计算函数**（naive
 *   `O(px·r²)` 会让 UI 冻结数秒到数分钟）。每次输入/参数变化只推进 `computeToken` 并置
 *   `pending`；真正的计算由 `use-selection-draft` 通过 `computeSelectionCoverage`
 *   （Rust/WASM processor）完成，再把结果以 `computed { token, coverage }` 送回。
 *   token 不匹配的迟到结果**整条丢弃**。
 * - **Confirm**：状态变为 `confirmed` 并给出唯一的提交载荷 ⇒ 调用方只写**一笔**主 History。
 * - **Cancel / 切工具 / 换层 / 换文档 / Reset**：`cancel`/`invalidate` ⇒ 直接丢弃，不留条目。
 * - **迟到结果**：`incoming` 携带请求时的目标快照；与当前 draft 目标不一致（或被更新的
 *   requestId 取代）时**整条丢弃**，用冻结契约 `checkSelectionResultFreshness` 判定。
 */
export type SelectionDraftStatus = 'idle' | 'preview' | 'confirmed'

export interface SelectionDraftTarget extends SelectionComputeTarget {}

export interface SelectionDraftCommit {
  readonly definition: SelectionDefinition
  readonly coverage: SelectionRaster
  readonly target: SelectionDraftTarget
}

export interface SelectionDraftState {
  readonly status: SelectionDraftStatus
  readonly target?: SelectionDraftTarget
  readonly baseCoverage?: SelectionRaster
  readonly incomingCoverage?: SelectionRaster
  /** 当前预览覆盖度（= base ∘ operation ∘ refinement 的 processor 重算结果）。 */
  readonly coverage?: SelectionRaster
  readonly definition?: SelectionDefinition
  readonly operation: SelectionOperation
  readonly refinement: SelectionRefinementParams
  /**
   * 异步计算版本号：每次输入/参数变化自增；`computed` 只接受当前 token 的结果，
   * 因此快速拖动参数时旧结果不会覆盖新结果。
   */
  readonly computeToken: number
  /** 是否有一次 processor 计算在飞（Confirm 会等待它落定）。 */
  readonly pending: boolean
  /**
   * base 是否已就绪（CUT-02-FIX P2-1）：已确认选区的底图是**异步解码**的，
   * 未就绪前不得用空底图启动计算（否则 Add/Subtract 的第一帧会丢掉既有选区），
   * Confirm 也不可用。无既有选区时 base 为空栅格且立即就绪。
   */
  readonly baseReady: boolean
  /**
   * `coverage` 的归属状态（SEL-STALE-01 防"确认旧结果"）：
   * - `fresh`：coverage 属于当前 `computeToken`（`coverageToken === computeToken`），可确认；
   * - `stale`：输入/参数已变化、新结果未回，保留上一帧仅用于显示，**不可确认**；
   * - `failed`：当前 token 的 processor 计算失败，保留上一帧仅用于显示，**不可确认**。
   */
  readonly coverageValidity: 'fresh' | 'stale' | 'failed'
  /** `coverage` 是哪个 `computeToken` 的结果（与 `computeToken` 相等且 fresh 才可确认）。 */
  readonly coverageToken: number
  /**
   * base 尚未就绪时收到的**最新** marquee 输入（latest-wins；CUT-02-FIX2）。
   *
   * 旧实现直接丢弃这类输入：WebKit 下 base（已确认选区解码/空栅格）到达较慢，
   * 最先几帧拖拽被丢掉，base 到位后又"无事可算" ⇒ 覆盖层永不出现。
   * 这里保留它，`base` 到达时立刻用它 + base 触发计算，不需要用户再拖一次。
   */
  readonly pendingMarquee?: { readonly coverage: SelectionRaster }
  /** 已提交载荷（`status === 'confirmed'` 时存在）。 */
  readonly committed?: SelectionDraftCommit
  /** 状态版本号：每次状态变化自增，供覆盖层增量更新判断。 */
  readonly revision: number
}

export const INITIAL_SELECTION_DRAFT: SelectionDraftState = {
  status: 'idle',
  operation: 'replace',
  refinement: DEFAULT_SELECTION_REFINEMENT,
  computeToken: 0,
  pending: false,
  baseReady: false,
  coverageValidity: 'fresh',
  coverageToken: 0,
  revision: 0,
}

export type SelectionDraftAction =
  /**
   * 开始一轮 draft。`base` = 已确认选区的覆盖度（同图层/源资产）；
   * 省略表示"仍在异步解码" ⇒ `baseReady=false`，计算与 Confirm 都被门控。
   */
  | { readonly type: 'begin'; readonly target: SelectionDraftTarget; readonly base?: SelectionRaster }
  /** base 解码完成（或确定为空栅格）：解除门控并触发首次计算。 */
  | { readonly type: 'base'; readonly coverage: SelectionRaster; readonly ready: true }
  | {
      readonly type: 'incoming'
      readonly target: SelectionDraftTarget
      readonly coverage: SelectionRaster
      readonly definition?: SelectionDefinition
      readonly operation?: SelectionOperation
    }
  | { readonly type: 'operation'; readonly operation: SelectionOperation }
  | { readonly type: 'refinement'; readonly refinement: Partial<SelectionRefinementParams> }
  /**
   * Marquee 工具的**原始输入**（CUT-02）：拖拽形状栅格化后的抗锯齿覆盖度。
   * 每次拖拽刷新都替换 `incomingCoverage`（不累计），base 保持既有选区或空栅格。
   * `base` 只在第一次输入时采用（例如确认过的选区作为 Add/Subtract 的底）。
   */
  | {
      readonly type: 'marquee'
      readonly coverage: SelectionRaster
      /** 计算底：既有选区覆盖度，或同尺寸全 0 栅格（由调用方提供，reducer 不做栅格构造）。 */
      readonly base: SelectionRaster
      readonly operation?: SelectionOperation
    }
  /** processor 计算完成（`token` 必须是本轮 token，否则是迟到结果）。 */
  | { readonly type: 'computed'; readonly token: number; readonly coverage: SelectionRaster }
  /** processor 计算失败：只结束 pending，保留上一次可用预览（不提交、不报历史）。 */
  | { readonly type: 'compute-failed'; readonly token: number }
  | { readonly type: 'confirm' }
  | { readonly type: 'cancel' }
  | { readonly type: 'invalidate' }

function sameTarget(left: SelectionDraftTarget, right: SelectionDraftTarget): boolean {
  return checkSelectionResultFreshness(left, right).accepted
}


/** 把一次 marquee 输入并入状态（base 已就绪后的统一入口）：replace 直接作为 base，其余与 base 合成。 */
function applyMarqueeInput(
  state: SelectionDraftState,
  coverage: SelectionRaster,
  fallbackBase: SelectionRaster,
  operationOverride?: SelectionOperation,
): SelectionDraftState {
  const operation = operationOverride ?? state.operation
  // FIX9：非 replace 的布尔运算应在**当前预览结果**上继续（Add 后再 Subtract 等可累积），
  // 否则每次操作都只相对最初的 base，用户会感觉"添加/减去/相交没有效果"。
  const base = operation === 'replace'
    ? (state.baseCoverage ?? fallbackBase)
    : (state.coverage ?? state.baseCoverage ?? fallbackBase)
  // `replace` 语义下"新形状"就是全部结果：直接作为 base 输入（省掉一次 WASM combine），
  // 但细化（expand/feather）仍从这份原始结果重算，语义与 combine('replace') 完全等价。
  if (operation === 'replace') {
    return {
      ...state,
      operation,
      baseCoverage: coverage,
      incomingCoverage: undefined,
      pendingMarquee: undefined,
      computeToken: state.computeToken + 1,
      pending: true,
      coverageValidity: 'stale',
      revision: state.revision + 1,
    }
  }
  return {
    ...state,
    operation,
    baseCoverage: base,
    incomingCoverage: coverage,
    pendingMarquee: undefined,
    computeToken: state.computeToken + 1,
    pending: true,
    coverageValidity: 'stale',
    revision: state.revision + 1,
  }
}

export function selectionDraftReducer(
  state: SelectionDraftState,
  action: SelectionDraftAction,
): SelectionDraftState {
  switch (action.type) {
    case 'begin': {
      // 新一轮 draft：清空旧预览，并让任何在飞的旧计算结果失效。
      // **operation / refinement 是用户参数偏好，跨 draft/确认保留**（CUT-02-FIX P2-1）；
      // 已确认选区的覆盖度作为 base（同图层/源资产）；异步解码中则 baseReady=false 门控。
      return {
        ...INITIAL_SELECTION_DRAFT,
        operation: state.operation,
        refinement: state.refinement,
        status: 'preview',
        target: action.target,
        baseCoverage: action.base,
        baseReady: action.base !== undefined,
        computeToken: state.computeToken + 1,
        pending: action.base !== undefined,
        // 新一轮 draft 还没有任何结果：coverageToken 与 computeToken 不同 ⇒ 不可确认。
        coverageValidity: 'stale',
        coverageToken: state.computeToken,
        revision: state.revision + 1,
      }
    }
    case 'base': {
      if (state.status !== 'preview' || state.baseReady) return state
      const pendingMarquee = state.pendingMarquee
      const ready: SelectionDraftState = {
        ...state,
        baseCoverage: action.coverage,
        baseReady: true,
        pendingMarquee: undefined,
        // 有待处理拖拽 ⇒ 立刻用它计算；没有则只排队等待输入（等 marquee 到时再算）。
        pending: pendingMarquee !== undefined,
        computeToken: state.computeToken + 1,
        coverageValidity: 'stale',
        revision: state.revision + 1,
      }
      if (!pendingMarquee) return ready
      // 回放：与直接收到 marquee 时完全同一套语义（replace 直通 / 其余与 base 合成）。
      return applyMarqueeInput(ready, pendingMarquee.coverage, action.coverage)
    }
    case 'incoming': {
      // 迟到结果：目标已变/被新请求取代 ⇒ 整条丢弃（不进预览、不进 History）。
      if (!state.target || !sameTarget(action.target, state.target)) return state
      const operation = action.operation ?? state.operation
      const first = state.baseCoverage === undefined
      return {
        ...state,
        status: 'preview',
        operation,
        // 第一次进入 draft 时把结果作为 base；之后的 incoming 作为"新增"输入参与运算。
        baseCoverage: first ? action.coverage : state.baseCoverage,
        // incoming 自带同步 base ⇒ base 立即就绪（与 marquee 的异步 base 门控区分）。
        baseReady: true,
        incomingCoverage: first ? undefined : action.coverage,
        definition: action.definition ?? state.definition,
        committed: undefined,
        computeToken: state.computeToken + 1,
        pending: true,
        // 旧 coverage（若有）属于上一 token：保留显示但不可确认。
        coverageValidity: 'stale',
        revision: state.revision + 1,
      }
    }
    case 'marquee': {
      // 必须先 `begin()`（拿到目标快照）；否则没有可提交的归属。
      if (state.status !== 'preview' || !state.target) return state
      // base 未就绪（已确认选区仍在异步解码）⇒ **不丢弃输入**：记住最新一次（latest-wins），
      // 保持 pending，等 `base` 到达时立刻用它计算（否则 WebKit 上最先几帧拖拽会白丢）。
      if (!state.baseReady) {
        return { ...state, pendingMarquee: { coverage: action.coverage }, pending: true, revision: state.revision + 1 }
      }
      return applyMarqueeInput(state, action.coverage, action.base, action.operation)
    }
    case 'operation': {
      // 用户参数偏好：任何状态都可设置（CUT-02-FIX P2-1：确认后/空闲时也能先选好 Add/Subtract）。
      if (state.operation === action.operation) return state
      if (state.status !== 'preview') {
        return { ...state, operation: action.operation, revision: state.revision + 1 }
      }
      // FIX9：切换操作**只影响下一次拖拽**，不重新计算当前预览（否则会用上一次的 incoming
      // 重新合并、把当前选区改掉，用户会感觉"点添加/减去后选区乱变"）。
      return {
        ...state,
        operation: action.operation,
        incomingCoverage: undefined,
        computeToken: state.computeToken + 1,
        coverageToken: state.computeToken + 1,
        pending: false,
        coverageValidity: state.coverage ? 'fresh' : state.coverageValidity,
        revision: state.revision + 1,
      }
    }
    case 'refinement': {
      if (state.status !== 'preview') return state
      const refinement: SelectionRefinementParams = { ...state.refinement, ...action.refinement }
      return {
        ...state,
        refinement,
        computeToken: state.computeToken + 1,
        pending: true,
        coverageValidity: 'stale',
        revision: state.revision + 1,
      }
    }
    case 'computed': {
      // 迟到结果：token 已被更新的一轮取代 ⇒ 整条丢弃。
      if (state.status !== 'preview' || action.token !== state.computeToken) return state
      return {
        ...state,
        coverage: action.coverage,
        pending: false,
        coverageValidity: 'fresh',
        coverageToken: action.token,
        revision: state.revision + 1,
      }
    }
    case 'compute-failed': {
      if (state.status !== 'preview' || action.token !== state.computeToken) return state
      // 失败不提交、不静默：保留上一帧继续显示（避免闪烁），但标记 failed ⇒ 不可确认。
      return { ...state, pending: false, coverageValidity: 'failed', revision: state.revision + 1 }
    }
    case 'confirm': {
      // 双重防护（SEL-STALE-01）：UI 的 disabled 只是第一道，reducer 也拒绝任何
      // "coverage 不属于当前 token / 仍在计算 / 已失败" 的确认，绝不把旧结果写进 History。
      if (state.status !== 'preview' || !state.coverage || !state.target) return state
      if (state.pending || !state.baseReady || state.coverageValidity !== 'fresh' || state.coverageToken !== state.computeToken) {
        return state
      }
      const definition: SelectionDefinition = state.definition ?? {
        kind: 'raster',
        assetId: state.target.sourceAssetId,
        width: state.coverage.width,
        height: state.coverage.height,
      }
      return {
        ...state,
        status: 'confirmed',
        committed: { definition, coverage: state.coverage, target: state.target },
        revision: state.revision + 1,
      }
    }
    case 'cancel':
    case 'invalidate': {
      if (state.status === 'idle') return state
      // 丢弃预览/提交载荷，但**保留用户参数偏好**（operation/refinement，CUT-02-FIX P2-1）。
      return {
        ...INITIAL_SELECTION_DRAFT,
        operation: state.operation,
        refinement: state.refinement,
        computeToken: state.computeToken + 1,
        revision: state.revision + 1,
      }
    }
    default:
      return state
  }
}
