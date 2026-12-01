import { useState } from 'react'

import {
  LOCAL_WARP_QUALITIES,
  WARP_GRID_MAX_COLUMNS,
  WARP_GRID_MAX_ROWS,
  WARP_GRID_MIN_DIVISIONS,
  type LocalWarpControlPoint,
  type LocalWarpQuality,
  type LocalWarpPoint,
} from '../../core/index.js'
import { useI18n } from '../../i18n/index.js'
import { canApplyWarp, type WarpSessionState } from './warp-session.js'
import { isLowConfidence } from './warp-candidate.js'

/**
 * Local Warp 属性栏（WARP-02b）。
 *
 * 只做**受控展示 + 事件上抛**：不持有草稿、不调 reducer、不碰 Processor / History。
 * 草稿的唯一真相在调用方的 `warpSessionReducer`，Canvas 拖点与属性栏改值因此天然同源
 * （文档 §3「Canvas 拖点也必须同步属性栏」）。
 *
 * 交互约定：
 * - 会话只有 `editing` 才可编辑；`idle`/`applying`/`applied` 时整条栏 `aria-disabled`
 *   且每个控件 `disabled`（保留在 DOM 中，便于测试与读屏软件解释"为什么不能改"）。
 * - `canApplyWarp(state)` 为 false（恒等网格 / 无草稿 / 非 editing）时「应用」禁用。
 * - 网格行列是**顶点数**（WARP-01 冻结语义：`columns - 1` = 分段数），输入夹在
 *   `[WARP_GRID_MIN_DIVISIONS + 1, WARP_GRID_MAX_*]` 即 2–64；只有用户真的改了数值才回调，
 *   回车/失焦不会把同一个值再回写一遍（避免无意义的重建网格 + `warpRevision` 递增）。
 * - 精确坐标输入是无受控草稿（`position` 始终来自 state），只有合法有限数才回调，
 *   保证"输入到一半的空串"不会把控制点甩到 NaN/0 上。**X/Y 以两轴合成一次回调**：
 *   调用方在回调后必须用新 state 重新渲染（受控组件的常规契约），否则另一轴读到的是旧值。
 *
 * 测试钩子：`data-canvasforge-region="warp-options"`、`data-canvasforge-warp-columns-input`、
 * `data-canvasforge-warp-rows-input`、`data-canvasforge-warp-quality`、`data-canvasforge-warp-control-x` /
 * `-y`、`data-canvasforge-warp-reset` / `-apply` / `-cancel`，以及 `data-canvasforge-warp-status`。
 */
export interface WarpOptionsBarProps {
  /** 当前 Warp 草稿会话（唯一真相，来自 `warpSessionReducer`）。 */
  state: WarpSessionState
  /** 画布上当前选中的控制点 ID；为空表示没有选中，精确坐标输入禁用。 */
  selectedControlId?: string | null
  /** 网格顶点数变更（调用方转发为 `setGridSize`）。 */
  onChangeGridSize(columns: number, rows: number): void
  /** 质量档位变更（调用方转发为 `setQuality`）。 */
  onChangeQuality(previewQuality: LocalWarpQuality, renderQuality: LocalWarpQuality): void
  /** 选中控制点精确坐标变更（调用方转发为 `moveControlPoint`）。 */
  onMoveSelectedControl(position: LocalWarpPoint): void
  /** 所有控制点复位到源坐标。 */
  onResetGrid(): void
  /** 应用草稿（落盘为一笔主 History）。 */
  onApply(): void
  /** 取消草稿（整体丢弃）。 */
  onCancel(): void
  /**
   * WARP-04：请求一个 AI 候选（Mock 或真实 provider）。
   * 不传则不显示候选区，保持属性栏在无 Provider 时的原样。
   */
  onProposeCandidate?: () => void
  readonly onAcceptCandidate?: () => void
  readonly onRejectCandidate?: () => void
  /** 是否正在等待候选返回。 */
  readonly candidateBusy?: boolean
}

/** 网格顶点数下限：WARP-01 `grid-too-small` 要求至少 2×2 个节点。 */
const GRID_MIN_VERTICES = WARP_GRID_MIN_DIVISIONS + 1

/** 把任意输入夹成合法的网格顶点数；非有限值返回 `undefined`（不回调）。 */
export function clampWarpGridVertices(value: number, axis: 'columns' | 'rows'): number | undefined {
  if (!Number.isFinite(value)) return undefined
  const max = axis === 'columns' ? WARP_GRID_MAX_COLUMNS : WARP_GRID_MAX_ROWS
  return Math.min(max, Math.max(GRID_MIN_VERTICES, Math.round(value)))
}

/**
 * 精确坐标输入的显式格式：`warp-overlay.tsx` 的 `formatWarpCoordinate` 保留一位小数，
 * 但那是**只读展示**；这里把"展示字符串 → 数值"拆出来，插入符不会在用户输入
 * `12.345` 时被格式化成 `12.3`。
 */
function coordinateText(value: number): string {
  if (!Number.isFinite(value)) return ''
  // 去掉浮点噪声（例如 33.33333333333333），但保留用户输入的精度到 3 位。
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000)
}

/** 没有选中控制点时，坐标输入显示空串而不是 0，避免误读成"控制点在原点"。 */
export function WarpOptionsBar({
  state,
  selectedControlId,
  onChangeGridSize,
  onChangeQuality,
  onMoveSelectedControl,
  onResetGrid,
  onApply,
  onCancel,
  onProposeCandidate,
  onAcceptCandidate,
  onRejectCandidate,
  candidateBusy = false,
}: WarpOptionsBarProps): React.ReactNode {
  const { t } = useI18n()
  // 行列输入的本地草稿：允许用户清空后重新输入，但只有夹取后的整数才上抛。
  const [columnsDraft, setColumnsDraft] = useState<string | null>(null)
  const [rowsDraft, setRowsDraft] = useState<string | null>(null)

  const draft = state.draft
  const editing = state.status === 'editing' && draft !== null
  const columns = draft?.columns ?? GRID_MIN_VERTICES
  const rows = draft?.rows ?? GRID_MIN_VERTICES
  const canApply = canApplyWarp(state)
  const busy = state.status === 'applying'

  const selected: LocalWarpControlPoint | undefined = draft && selectedControlId
    ? draft.controlPoints.find((point) => point.id === selectedControlId)
    : undefined
  // 固定点（pinned）与锁定点（locked）由契约表达，交互层同样禁止手改坐标。
  const controlEditable = editing && selected !== undefined
    && selected.locked !== true && selected.pinned !== true

  const commitColumnCount = (raw: string): void => {
    setColumnsDraft(null)
    const next = clampWarpGridVertices(Number(raw), 'columns')
    if (next === undefined || !editing || next === columns) return
    onChangeGridSize(next, rows)
  }

  const commitRowCount = (raw: string): void => {
    setRowsDraft(null)
    const next = clampWarpGridVertices(Number(raw), 'rows')
    if (next === undefined || !editing || next === rows) return
    onChangeGridSize(columns, next)
  }

  const commitCoordinate = (axis: 'x' | 'y', raw: string): void => {
    if (!selected || !controlEditable) return
    // 空串必须显式拒绝：`Number('') === 0`，否则清空输入框会把控制点甩到 0。
    if (raw.trim() === '') return
    const value = Number(raw)
    if (!Number.isFinite(value)) return
    const next = axis === 'x' ? { x: value, y: selected.position.y } : { x: selected.position.x, y: value }
    if (next.x === selected.position.x && next.y === selected.position.y) return
    onMoveSelectedControl(next)
  }

  const statusText = busy
    ? t('editor.warp.applying')
    : state.status === 'applied'
      ? t('editor.warp.applied')
      : !editing
        ? t('editor.warp.idleHint')
        : null

  return (
    <div
      className="canvasforge-selection-options canvasforge-warp-options"
      data-canvasforge-region="warp-options"
      data-canvasforge-warp-status={state.status}
      data-canvasforge-warp-editable={editing ? 'true' : 'false'}
      data-canvasforge-warp-can-apply={canApply ? 'true' : 'false'}
      role="group"
      aria-label={t('editor.warp.title')}
      aria-disabled={editing ? undefined : true}
    >
      <div className="canvasforge-selection-options-group" role="group" aria-label={t('editor.warp.grid.label')}>
        <label className="canvasforge-selection-options-field">
          <span>{t('editor.warp.grid.columns')}</span>
          <input
            type="number"
            min={GRID_MIN_VERTICES}
            max={WARP_GRID_MAX_COLUMNS}
            step={1}
            data-canvasforge-warp-columns-input
            aria-label={t('editor.warp.grid.columns')}
            aria-describedby="canvasforge-warp-grid-range"
            value={columnsDraft ?? String(columns)}
            disabled={!editing}
            onChange={(event) => setColumnsDraft(event.target.value)}
            onBlur={(event) => commitColumnCount(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitColumnCount(event.currentTarget.value)
              if (event.key === 'Escape') setColumnsDraft(null)
            }}
          />
        </label>
        <label className="canvasforge-selection-options-field">
          <span>{t('editor.warp.grid.rows')}</span>
          <input
            type="number"
            min={GRID_MIN_VERTICES}
            max={WARP_GRID_MAX_ROWS}
            step={1}
            data-canvasforge-warp-rows-input
            aria-label={t('editor.warp.grid.rows')}
            aria-describedby="canvasforge-warp-grid-range"
            value={rowsDraft ?? String(rows)}
            disabled={!editing}
            onChange={(event) => setRowsDraft(event.target.value)}
            onBlur={(event) => commitRowCount(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitRowCount(event.currentTarget.value)
              if (event.key === 'Escape') setRowsDraft(null)
            }}
          />
        </label>
        <span className="canvasforge-selection-options-hint" id="canvasforge-warp-grid-range">
          {t('editor.warp.grid.range', { min: GRID_MIN_VERTICES, max: WARP_GRID_MAX_COLUMNS })}
        </span>
      </div>

      <label className="canvasforge-selection-options-field">
        <span>{t('editor.warp.quality.label')}</span>
        <select
          data-canvasforge-warp-quality
          aria-label={t('editor.warp.quality.label')}
          // 选中态以**预览质量**为准：它决定画布实时预览的成本，是最常调的档位。
          value={draft?.previewQuality ?? LOCAL_WARP_QUALITIES[0]}
          disabled={!editing}
          onChange={(event) => {
            const next = LOCAL_WARP_QUALITIES.find((quality) => quality === event.target.value)
            if (!next || !draft) return
            // 与 `createLocalWarpDefinition` 的默认一致：预览取所选档位，渲染固定走高（high）。
            // 只有真的变了才回调，避免无意义的 state 写入。
            if (next === draft.previewQuality && draft.renderQuality === 'high') return
            onChangeQuality(next, 'high')
          }}
        >
          {LOCAL_WARP_QUALITIES.map((quality) => (
            <option key={quality} value={quality}>{t(`editor.warp.quality.${quality}`)}</option>
          ))}
        </select>
      </label>

      <div className="canvasforge-selection-options-group" role="group" aria-label={t('editor.warp.control.label')}>
        <span className="canvasforge-selection-options-scope" data-canvasforge-warp-selected-control={selected?.id ?? ''}>
          {selected ? t('editor.warp.control.selected', { id: selected.id }) : t('editor.warp.noSelection')}
        </span>
        <label className="canvasforge-selection-options-field">
          <span>{t('editor.warp.control.x')}</span>
          <input
            type="number"
            step="any"
            data-canvasforge-warp-control-x
            aria-label={`${t('editor.warp.control.x')} (${t('editor.warp.control.label')})`}
            value={selected ? coordinateText(selected.position.x) : ''}
            disabled={!controlEditable}
            onChange={(event) => commitCoordinate('x', event.target.value)}
          />
        </label>
        <label className="canvasforge-selection-options-field">
          <span>{t('editor.warp.control.y')}</span>
          <input
            type="number"
            step="any"
            data-canvasforge-warp-control-y
            aria-label={`${t('editor.warp.control.y')} (${t('editor.warp.control.label')})`}
            value={selected ? coordinateText(selected.position.y) : ''}
            disabled={!controlEditable}
            onChange={(event) => commitCoordinate('y', event.target.value)}
          />
        </label>
      </div>

      {state.candidate && (
        <div className="canvasforge-warp-candidate" data-canvasforge-warp-candidate={state.candidate.kind}>
          <span data-canvasforge-warp-candidate-confidence={Math.round(state.candidate.confidence * 100)}>
            {t('editor.warp.candidate.label')} · {t('editor.warp.candidate.confidence', { value: Math.round(state.candidate.confidence * 100) })}
          </span>
          {isLowConfidence(state.candidate) && (
            <span className="canvasforge-warp-candidate-warning" data-canvasforge-warp-candidate-low-confidence>
              {t('editor.warp.candidate.lowConfidence')}
            </span>
          )}
          {state.candidate.kind === 'candidateWarp' ? (
            <>
              <button type="button" data-canvasforge-warp-accept-candidate onClick={onAcceptCandidate}>{t('editor.warp.candidate.accept')}</button>
              <button type="button" data-canvasforge-warp-reject-candidate onClick={onRejectCandidate}>{t('editor.warp.candidate.reject')}</button>
            </>
          ) : (
            <span className="canvasforge-warp-candidate-notice" data-canvasforge-warp-candidate-asset>
              {t('editor.warp.candidate.assetKind')}
            </span>
          )}
        </div>
      )}

      <div className="canvasforge-selection-options-actions">
        <button
          type="button"
          data-canvasforge-warp-reset
          aria-label={t('editor.warp.reset')}
          disabled={!editing}
          onClick={onResetGrid}
        >
          {t('editor.warp.reset')}
        </button>
        <button
          type="button"
          data-canvasforge-warp-apply
          aria-label={t('editor.warp.apply')}
          disabled={!canApply}
          aria-disabled={!canApply}
          onClick={onApply}
        >
          {t('editor.warp.apply')}
        </button>
        {onProposeCandidate && (
          <button type="button" data-canvasforge-warp-propose data-candidate-busy={candidateBusy ? 'true' : 'false'} disabled={!state.draft || candidateBusy} onClick={onProposeCandidate}>
            {candidateBusy ? t('editor.warp.candidate.proposing') : t('editor.warp.candidate.propose')}
          </button>
        )}
        <button
          type="button"
          data-canvasforge-warp-cancel
          aria-label={t('editor.warp.cancel')}
          // 取消在 idle 下没有可丢的草稿；applying 期间也禁用（落盘在途，取消会产生半提交）。
          disabled={!editing}
          onClick={onCancel}
        >
          {t('editor.warp.cancel')}
        </button>
      </div>

      {statusText && (
        <span className="canvasforge-selection-options-hint" role="status" data-canvasforge-warp-status-text>
          {statusText}
        </span>
      )}
      {editing && !canApply && (
        <span className="canvasforge-selection-options-hint" data-canvasforge-warp-identity-hint>
          {t('editor.warp.identityHint')}
        </span>
      )}
      {state.noticeKey && (
        <span className="canvasforge-selection-options-notice" role="alert" data-canvasforge-warp-notice>
          {t(state.noticeKey)}
        </span>
      )}
    </div>
  )
}