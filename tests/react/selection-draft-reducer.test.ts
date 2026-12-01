import { describe, expect, it } from 'vitest'

import { createSelectionRaster } from '../../src/core/selection/index.js'
import {
  INITIAL_SELECTION_DRAFT,
  selectionDraftReducer,
  type SelectionDraftState,
  type SelectionDraftTarget,
} from '../../src/react/selection/selection-draft-reducer.js'

/**
 * SEL-WASM-01：reducer 现在是**异步计算状态机**（combine/refine 由 use-selection-draft
 * 通过 Rust/WASM processor 完成）。本文件只钉状态机：
 * - 输入/参数变化推进 `computeToken` 并置 `pending`，**不再同步算覆盖度**；
 * - 只有 token 匹配的 `computed` 才落预览；迟到/旧 token 整条丢弃；
 * - Confirm 只产生**一笔**提交载荷；Cancel/换层/换文档丢弃。
 * 计算语义（add(128,128)=128、subtract 公式、refinement 重算）由
 * `selection-draft-compute.test.ts` 用 mock processor 钉住。
 */

const target = (overrides: Partial<SelectionDraftTarget> = {}): SelectionDraftTarget => ({
  requestId: 'req-1',
  documentId: 'doc-1',
  layerId: 'layer-1',
  sourceAssetId: 'asset-1',
  sourceRevision: 'rev-1',
  ...overrides,
})

function raster(width: number, height: number, values: number[]) {
  return createSelectionRaster(width, height, values)
}

function begin(
  state: SelectionDraftState = INITIAL_SELECTION_DRAFT,
  overrides?: Partial<SelectionDraftTarget>,
  base?: ReturnType<typeof raster>,
) {
  return selectionDraftReducer(state, { type: 'begin', target: target(overrides), base })
}

function withIncoming(values: number[], product = 0) {
  const preview = begin()
  const incoming = selectionDraftReducer(preview, {
    type: 'incoming',
    target: target(),
    coverage: raster(2, 2, values),
  })
  return selectionDraftReducer(incoming, {
    type: 'computed',
    token: incoming.computeToken,
    coverage: raster(2, 2, values.map((value) => value + product)),
  })
}

describe('selection draft reducer (async processor contract)', () => {
  it('starts a preview without computing coverage until the processor reports back', () => {
    // marquee 的 base 是异步解码的：begin 之后 baseReady=false，此时不启动任何计算。
    const preview = begin()
    expect(preview.status).toBe('preview')
    expect(preview.baseReady).toBe(false)
    expect(preview.pending).toBe(false)
    expect(preview.coverage).toBeUndefined()

    const incoming = selectionDraftReducer(preview, {
      type: 'incoming',
      target: target(),
      coverage: raster(2, 2, [128, 0, 0, 0]),
    })
    // 输入只进状态：等 processor 结果（不再同步调用 TS naive 实现）。
    expect(incoming.pending).toBe(true)
    expect(incoming.coverage).toBeUndefined()
    expect(incoming.computeToken).toBeGreaterThan(preview.computeToken)
    expect(incoming.baseCoverage?.coverage[0]).toBe(128)
    expect(incoming.baseReady).toBe(true)
    expect(incoming.incomingCoverage).toBeUndefined()
  })

  it('only accepts a computed result whose token matches the current request', () => {
    const preview = begin()
    const incoming = selectionDraftReducer(preview, {
      type: 'incoming', target: target(), coverage: raster(2, 2, [128, 0, 0, 0]),
    })
    const settled = selectionDraftReducer(incoming, {
      type: 'computed', token: incoming.computeToken, coverage: raster(2, 2, [200, 0, 0, 0]),
    })
    expect(settled.pending).toBe(false)
    expect(settled.coverage?.coverage[0]).toBe(200)

    // 旧 token（迟到结果）不得覆盖当前预览。
    const stale = selectionDraftReducer(settled, {
      type: 'computed', token: incoming.computeToken - 1, coverage: raster(2, 2, [7, 7, 7, 7]),
    })
    expect(stale).toBe(settled)
  })

  it('drops late results whose target no longer matches (freshness contract)', () => {
    const preview = withIncoming([255, 0, 0, 0])
    const lateDocument = selectionDraftReducer(preview, {
      type: 'incoming',
      target: target({ documentId: 'doc-2' }),
      coverage: raster(2, 2, [0, 255, 0, 0]),
    })
    const lateLayer = selectionDraftReducer(preview, {
      type: 'incoming',
      target: target({ layerId: 'layer-2' }),
      coverage: raster(2, 2, [0, 255, 0, 0]),
    })
    const superseded = selectionDraftReducer(preview, {
      type: 'incoming',
      target: target({ requestId: 'req-2' }),
      coverage: raster(2, 2, [0, 255, 0, 0]),
    })
    for (const state of [lateDocument, lateLayer, superseded]) {
      expect(state).toBe(preview)
      expect(state.committed).toBeUndefined()
    }
  })

  it('operation switches keep the current preview and refinement changes invalidate the request', () => {
    const preview = withIncoming([128, 0, 0, 0])
    // FIX9：切换布尔运算**不重算**当前预览（只影响下一次拖拽）。
    const operated = selectionDraftReducer(preview, { type: 'operation', operation: 'add' })
    expect(operated.operation).toBe('add')
    expect(operated.pending).toBe(false)
    expect(operated.incomingCoverage).toBeUndefined()
    expect(operated.coverageValidity).toBe('fresh')
    // 旧预览保留；旧 token 的结果不得再被接受。
    expect(operated.coverage?.coverage[0]).toBe(128)
    const stale = selectionDraftReducer(operated, {
      type: 'computed', token: preview.computeToken, coverage: raster(2, 2, [9, 9, 9, 9]),
    })
    expect(stale).toBe(operated)

    const refined = selectionDraftReducer(operated, { type: 'refinement', refinement: { featherPx: 1 } })
    expect(refined.refinement.featherPx).toBe(1)
    expect(refined.pending).toBe(true)
    expect(refined.computeToken).toBeGreaterThan(operated.computeToken)
  })

  it('confirm produces exactly one commit payload; cancel and invalidate drop everything', () => {
    const preview = withIncoming([255, 0, 0, 0])
    const confirmed = selectionDraftReducer(preview, { type: 'confirm' })
    expect(confirmed.status).toBe('confirmed')
    expect(confirmed.committed?.coverage.coverage[0]).toBe(255)
    expect(confirmed.committed?.target.layerId).toBe('layer-1')

    expect(selectionDraftReducer(preview, { type: 'cancel' }).status).toBe('idle')
    const invalidated = selectionDraftReducer(preview, { type: 'invalidate' })
    expect(invalidated.status).toBe('idle')
    expect(invalidated.committed).toBeUndefined()
    expect(invalidated.coverage).toBeUndefined()
    // 取消后旧 token 结果不得再落回预览。
    expect(selectionDraftReducer(invalidated, {
      type: 'computed', token: preview.computeToken, coverage: raster(2, 2, [1, 1, 1, 1]),
    })).toBe(invalidated)
  })

  it('marks a failed processor run as settled without committing stale data', () => {
    const preview = begin()
    const incoming = selectionDraftReducer(preview, {
      type: 'incoming', target: target(), coverage: raster(2, 2, [10, 10, 10, 10]),
    })
    const failed = selectionDraftReducer(incoming, { type: 'compute-failed', token: incoming.computeToken })
    expect(failed.pending).toBe(false)
    expect(failed.status).toBe('preview')
    expect(failed.coverage).toBeUndefined()
    expect(failed.committed).toBeUndefined()
  })

  it('keeps the operation preference while idle but still ignores confirm and refinement', () => {
    // CUT-02-FIX P2-1：operation 是用户参数偏好，空闲时也能先选好（确认后再画会沿用它）。
    expect(selectionDraftReducer(INITIAL_SELECTION_DRAFT, { type: 'operation', operation: 'add' }).operation).toBe('add')
    expect(selectionDraftReducer(INITIAL_SELECTION_DRAFT, { type: 'confirm' })).toBe(INITIAL_SELECTION_DRAFT)
    expect(selectionDraftReducer(INITIAL_SELECTION_DRAFT, { type: 'refinement', refinement: { expandPx: 2 } })).toBe(INITIAL_SELECTION_DRAFT)
  })

  it('bumps the revision on every real change so the overlay can update incrementally', () => {
    const preview = withIncoming([255, 0, 0, 0])
    const computed = selectionDraftReducer(preview, {
      type: 'computed', token: preview.computeToken, coverage: raster(2, 2, [128, 128, 0, 0]),
    })
    expect(computed.revision).toBeGreaterThan(preview.revision)
    const operated = selectionDraftReducer(computed, { type: 'operation', operation: 'intersect' })
    expect(operated.revision).toBeGreaterThan(computed.revision)
  })

  it('refuses to confirm a previous token\'s coverage after the current token fails (SEL-STALE-01 P2)', () => {
    // preview(r=8) 已计算成功。
    const preview = withIncoming([200, 0, 0, 0])
    expect(preview.coverageValidity).toBe('fresh')
    expect(preview.coverageToken).toBe(preview.computeToken)

    // 改参数 r=64：旧 coverage 保留显示，但标记 stale、不可确认。
    const parameterChanged = selectionDraftReducer(preview, { type: 'refinement', refinement: { expandPx: 64 } })
    expect(parameterChanged.coverageValidity).toBe('stale')
    expect(parameterChanged.pending).toBe(true)
    // stale 期间点 Confirm 不得产生提交。
    expect(selectionDraftReducer(parameterChanged, { type: 'confirm' })).toBe(parameterChanged)

    // 当前 token 的 WASM 计算失败：pending 清掉，但旧结果仍是 r=8 ⇒ 必须标 failed。
    const failed = selectionDraftReducer(parameterChanged, {
      type: 'compute-failed', token: parameterChanged.computeToken,
    })
    expect(failed.pending).toBe(false)
    expect(failed.coverageValidity).toBe('failed')
    // 上一帧仍保留用于显示（避免闪烁）……
    expect(failed.coverage?.coverage[0]).toBe(200)
    // ……但 reducer 的 confirm 必须拒绝，绝不把 r=8 的旧结果当 r=64 写进 History。
    const confirmAttempt = selectionDraftReducer(failed, { type: 'confirm' })
    expect(confirmAttempt).toBe(failed)
    expect(confirmAttempt.status).toBe('preview')
    expect(confirmAttempt.committed).toBeUndefined()
  })

  it('allows confirm only after the current token succeeds again', () => {
    const preview = withIncoming([200, 0, 0, 0])
    const parameterChanged = selectionDraftReducer(preview, { type: 'refinement', refinement: { expandPx: 64 } })
    const failed = selectionDraftReducer(parameterChanged, {
      type: 'compute-failed', token: parameterChanged.computeToken,
    })
    expect(selectionDraftReducer(failed, { type: 'confirm' })).toBe(failed)

    // 重试成功：当前 token 的 computed 才恢复可确认性。
    const retried = selectionDraftReducer(failed, { type: 'refinement', refinement: { expandPx: 63 } })
    const computed = selectionDraftReducer(retried, {
      type: 'computed', token: retried.computeToken, coverage: raster(2, 2, [200, 64, 0, 0]),
    })
    expect(computed.coverageValidity).toBe('fresh')
    expect(computed.coverageToken).toBe(computed.computeToken)
    const confirmed = selectionDraftReducer(computed, { type: 'confirm' })
    expect(confirmed.status).toBe('confirmed')
    expect(confirmed.committed?.coverage.coverage).toEqual(new Uint8Array([200, 64, 0, 0]))
  })

  it('keeps the confirmed selection as the base and preserves the operation across a new draft (P2-1)', () => {
    // 先确认一次 New 选区。
    const first = withIncoming([255, 0, 0, 0])
    const confirmed = selectionDraftReducer(first, { type: 'confirm' })
    expect(confirmed.status).toBe('confirmed')
    // 确认后用户选择 Add。
    const addSelected = selectionDraftReducer(confirmed, { type: 'operation', operation: 'add' })
    expect(addSelected.operation).toBe('add')
    // 再次开始 draft：operation 不得被重置，已确认覆盖度作为 base。
    const confirmedBase = confirmed.committed!.coverage
    const second = selectionDraftReducer(addSelected, {
      type: 'begin',
      target: target({ requestId: 'req-2' }),
      base: confirmedBase,
    })
    expect(second.operation).toBe('add')
    expect(second.baseCoverage).toBe(confirmedBase)
    expect(second.baseReady).toBe(true)
    expect(second.pending).toBe(true)
  })

  it('gates computation and confirm until the confirmed base is decoded (P2-1)', () => {
    // 已确认选区作为 base，但解码尚未完成 ⇒ baseReady=false。
    const pendingBase = selectionDraftReducer(INITIAL_SELECTION_DRAFT, {
      type: 'begin',
      target: target({ requestId: 'req-2' }),
    })
    expect(pendingBase.baseReady).toBe(false)
    // 未就绪时新拖拽输入被门控：不得用空底图启动计算，但**也不丢弃**（FIX2：latest-wins 暂存）。
    const gated = selectionDraftReducer(pendingBase, {
      type: 'marquee',
      coverage: raster(2, 2, [255, 0, 0, 0]),
      base: raster(2, 2, [0, 0, 0, 0]),
    })
    expect(gated.pendingMarquee?.coverage.coverage[0]).toBe(255)
    expect(gated.coverage).toBeUndefined()
    expect(selectionDraftReducer(gated, { type: 'confirm' })).toBe(gated)
    // base 解码完成但没有待处理输入 ⇒ 只解门控，不启动空计算。
    const readyWithoutInput = selectionDraftReducer(pendingBase, { type: 'base', coverage: raster(2, 2, [255, 0, 0, 0]), ready: true })
    expect(readyWithoutInput.baseReady).toBe(true)
    expect(readyWithoutInput.pending).toBe(false)
    // 之后到来的拖拽输入按当前 operation 计算。
    const ready = selectionDraftReducer(readyWithoutInput, {
      type: 'marquee', coverage: raster(2, 2, [128, 0, 0, 0]), base: raster(2, 2, [0, 0, 0, 0]),
    })
    expect(ready.pending).toBe(true)
    const computed = selectionDraftReducer(ready, {
      type: 'computed', token: ready.computeToken, coverage: raster(2, 2, [128, 0, 0, 0]),
    })
    expect(selectionDraftReducer(computed, { type: 'confirm' }).status).toBe('confirmed')
  })

  it('keeps the latest marquee input while the base is decoding and replays it when the base arrives (FIX2)', () => {
    // begin 不带 base ⇒ baseReady=false（已确认选区仍在解码）。
    const addSelected = selectionDraftReducer(INITIAL_SELECTION_DRAFT, { type: 'operation', operation: 'add' })
    const pendingBase = selectionDraftReducer(addSelected, {
      type: 'begin',
      target: target({ requestId: 'req-2' }),
    })
    expect(pendingBase.baseReady).toBe(false)
    // 拖拽先于 base：输入必须被**记录**（latest-wins），而不是丢弃。
    const first = selectionDraftReducer(pendingBase, {
      type: 'marquee',
      coverage: raster(2, 2, [255, 0, 0, 0]),
      base: raster(2, 2, [0, 0, 0, 0]),
    })
    expect(first.pendingMarquee?.coverage.coverage[0]).toBe(255)
    expect(first.pending).toBe(true)
    // 还未计算 ⇒ Confirm 不可用。
    expect(selectionDraftReducer(first, { type: 'confirm' })).toBe(first)
    // base 到达：立刻用保存的输入触发计算（用户不需要再拖一次）。
    const base = raster(2, 2, [10, 10, 0, 0])
    const ready = selectionDraftReducer(first, { type: 'base', coverage: base, ready: true })
    expect(ready.baseReady).toBe(true)
    expect(ready.pending).toBe(true)
    expect(ready.pendingMarquee).toBeUndefined()
    expect(ready.baseCoverage).toBe(base)
    expect(ready.incomingCoverage?.coverage[0]).toBe(255)
    expect(ready.computeToken).toBeGreaterThan(first.computeToken)
    // computed 之后 Confirm 可用。
    const computed = selectionDraftReducer(ready, {
      type: 'computed', token: ready.computeToken, coverage: raster(2, 2, [255, 10, 0, 0]),
    })
    expect(selectionDraftReducer(computed, { type: 'confirm' }).status).toBe('confirmed')
  })

  it('a newer marquee replaces the queued one before the base arrives (latest-wins)', () => {
    const pendingBase = selectionDraftReducer(INITIAL_SELECTION_DRAFT, {
      type: 'begin',
      target: target({ requestId: 'req-2' }),
    })
    const first = selectionDraftReducer(pendingBase, {
      type: 'marquee', coverage: raster(2, 2, [1, 0, 0, 0]), base: raster(2, 2, [0, 0, 0, 0]),
    })
    const second = selectionDraftReducer(first, {
      type: 'marquee', coverage: raster(2, 2, [200, 0, 0, 0]), base: raster(2, 2, [0, 0, 0, 0]),
    })
    expect(second.pendingMarquee?.coverage.coverage[0]).toBe(200)
    const ready = selectionDraftReducer(second, { type: 'base', coverage: raster(2, 2, [10, 0, 0, 0]), ready: true })
    // replace（默认运算）下新形状直接作为结果；旧输入不得残留。
    expect(ready.baseCoverage?.coverage[0]).toBe(200)
    expect(ready.pendingMarquee).toBeUndefined()
  })

  it('cancel and invalidate keep the parameter preferences (P2-1)', () => {
    const preview = withIncoming([255, 0, 0, 0])
    const operated = selectionDraftReducer(preview, { type: 'operation', operation: 'subtract' })
    const refined = selectionDraftReducer(operated, { type: 'refinement', refinement: { expandPx: 3 } })
    const cancelled = selectionDraftReducer(refined, { type: 'cancel' })
    expect(cancelled.status).toBe('idle')
    expect(cancelled.operation).toBe('subtract')
    expect(cancelled.refinement.expandPx).toBe(3)
    const invalidated = selectionDraftReducer(refined, { type: 'invalidate' })
    expect(invalidated.operation).toBe('subtract')
  })

  it('a computed result for an older token cannot restore confirmability', () => {
    const preview = withIncoming([200, 0, 0, 0])
    const parameterChanged = selectionDraftReducer(preview, { type: 'refinement', refinement: { expandPx: 64 } })
    // 旧 token 的迟到结果 ⇒ 整条丢弃，stale 保持。
    const staleComputed = selectionDraftReducer(parameterChanged, {
      type: 'computed', token: preview.computeToken, coverage: raster(2, 2, [9, 9, 9, 9]),
    })
    expect(staleComputed).toBe(parameterChanged)
    expect(staleComputed.coverageValidity).toBe('stale')
    expect(selectionDraftReducer(staleComputed, { type: 'confirm' })).toBe(staleComputed)
  })
})
