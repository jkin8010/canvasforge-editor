/**
 * WARP-02 会话状态机测试。
 *
 * 重点锁住卡片验收项：拖拽只改草稿且推进 revision、锁定/固定点不可动、切目标作废草稿、
 * 迟到结果被丢弃、确认失败保留草稿、取消完全丢弃。
 */

import { describe, expect, it } from 'vitest'

import { createLocalWarpDefinition, type LocalWarpDefinition } from '../../src/core/index.js'
import {
  canApplyWarp,
  initialWarpSessionState,
  isWarpResultFresh,
  rebuildWarpGrid,
  resetWarpGrid,
  warpSessionReducer,
  type WarpSessionState,
} from '../../src/react/warp/warp-session.js'

const BOUNDS = { x: 0, y: 0, width: 120, height: 80 }

function draft(overrides: { columns?: number; rows?: number } = {}): LocalWarpDefinition {
  const columns = overrides.columns ?? 3
  const rows = overrides.rows ?? 3
  const controlPoints = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const source = {
        x: BOUNDS.x + (column / (columns - 1)) * BOUNDS.width,
        y: BOUNDS.y + (row / (rows - 1)) * BOUNDS.height,
      }
      controlPoints.push({ id: `grid:${column}:${row}`, column, row, source })
    }
  }
  return createLocalWarpDefinition({
    sourceAssetId: 'asset-1',
    sourceRevision: 'asset-rev-1',
    documentId: 'doc-1',
    layerId: 'layer-1',
    space: 'layer',
    bounds: BOUNDS,
    columns,
    rows,
    controlPoints,
    baseRevision: 'doc-rev-1',
  })
}

const IDENTITY = {
  documentId: 'doc-1',
  layerId: 'layer-1',
  sourceAssetId: 'asset-1',
  sourceRevision: 'asset-rev-1',
  baseRevision: 'doc-rev-1',
}

function editing(definition = draft()): WarpSessionState {
  return warpSessionReducer(initialWarpSessionState, { type: 'begin', identity: IDENTITY, draft: definition })
}

describe('warpSessionReducer', () => {
  it('starts idle and enters editing on begin', () => {
    expect(initialWarpSessionState.status).toBe('idle')
    const state = editing()
    expect(state.status).toBe('editing')
    expect(state.draft?.warpRevision).toBe(0)
  })

  it('moves a control point, bumps warpRevision and leaves history/meta untouched', () => {
    const before = editing()
    const next = warpSessionReducer(before, {
      type: 'moveControlPoint',
      pointId: 'grid:1:1',
      position: { x: 70, y: 30 },
    })
    const point = next.draft!.controlPoints.find((entry) => entry.id === 'grid:1:1')!
    expect(point.position).toEqual({ x: 70, y: 30 })
    // 源坐标永不改变（非破坏性）。
    expect(point.source).toEqual({ x: 60, y: 40 })
    expect(next.draft!.warpRevision).toBe(1)
    // 定义的身份字段在拖拽期间保持稳定。
    expect(next.draft!.baseRevision).toBe(before.draft!.baseRevision)
  })

  it('ignores unknown, locked and pinned control points', () => {
    const definition = draft()
    const locked: LocalWarpDefinition = {
      ...definition,
      controlPoints: definition.controlPoints.map((point) => (
        point.id === 'grid:0:0' ? { ...point, locked: true } : point
      )),
    }
    const pinnedFromLocked = warpSessionReducer(editing(locked), {
      type: 'moveControlPoint',
      pointId: 'grid:0:0',
      position: { x: 5, y: 5 },
    })
    expect(pinnedFromLocked.draft!.warpRevision).toBe(0)

    const fromPinned = warpSessionReducer(editing(), {
      type: 'moveControlPoint',
      pointId: 'does-not-exist',
      position: { x: 5, y: 5 },
    })
    expect(fromPinned.draft!.warpRevision).toBe(0)
  })

  it('ignores non-finite coordinates', () => {
    const state = warpSessionReducer(editing(), {
      type: 'moveControlPoint',
      pointId: 'grid:1:1',
      position: { x: Number.NaN, y: 10 },
    })
    expect(state.draft!.warpRevision).toBe(0)
  })

  it('does not bump the revision for a no-op move', () => {
    const start = editing()
    const same = start.draft!.controlPoints.find((point) => point.id === 'grid:1:1')!
    const state = warpSessionReducer(start, {
      type: 'moveControlPoint',
      pointId: 'grid:1:1',
      position: { ...same.position },
    })
    expect(state.draft!.warpRevision).toBe(0)
  })

  it('resets every point back to its source and bumps the revision', () => {
    const moved = warpSessionReducer(editing(), {
      type: 'moveControlPoint',
      pointId: 'grid:2:2',
      position: { x: 200, y: 200 },
    })
    expect(canApplyWarp(moved)).toBe(true)
    const reset = warpSessionReducer(moved, { type: 'resetGrid' })
    expect(reset.draft!.controlPoints.every((point) => point.position.x === point.source.x)).toBe(true)
    expect(reset.draft!.warpRevision).toBe(2)
    expect(canApplyWarp(reset)).toBe(false)
  })

  it('rebuilds the grid at a new density keeping the bounds', () => {
    const state = warpSessionReducer(editing(), { type: 'setGridSize', columns: 5, rows: 4 })
    expect(state.draft!.columns).toBe(5)
    expect(state.draft!.rows).toBe(4)
    expect(state.draft!.controlPoints).toHaveLength(20)
    expect(state.draft!.bounds).toEqual(BOUNDS)
    expect(state.draft!.warpRevision).toBe(1)
  })

  it('rejects an invalid grid size instead of corrupting the draft', () => {
    const state = warpSessionReducer(editing(), { type: 'setGridSize', columns: 1, rows: 3 })
    expect(state.draft!.columns).toBe(3)
    expect(state.draft!.warpRevision).toBe(0)
    expect(rebuildWarpGrid(draft(), 0, 2)).toBeUndefined()
  })

  it('changes quality without invalidating in-flight previews', () => {
    const state = warpSessionReducer(editing(), { type: 'setQuality', previewQuality: 'high', renderQuality: 'standard' })
    expect(state.draft!.previewQuality).toBe('high')
    expect(state.draft!.renderQuality).toBe('standard')
    // 质量不参与几何，因此不推进 warpRevision。
    expect(state.draft!.warpRevision).toBe(0)
  })

  it('keeps the draft when applying fails and clears it when applied', () => {
    const moved = warpSessionReducer(editing(), {
      type: 'moveControlPoint',
      pointId: 'grid:1:1',
      position: { x: 70, y: 30 },
    })
    const applying = warpSessionReducer(moved, { type: 'beginApply' })
    expect(applying.status).toBe('applying')

    const failed = warpSessionReducer(applying, { type: 'applyFailed', noticeKey: 'editor.warp.failed' })
    expect(failed.status).toBe('editing')
    expect(failed.draft).not.toBeNull()
    expect(failed.noticeKey).toBe('editor.warp.failed')

    const applied = warpSessionReducer(applying, { type: 'applied' })
    expect(applied.status).toBe('applied')
    expect(applied.draft).toBeNull()
  })

  it('drops everything on cancel and on a target change', () => {
    const moved = warpSessionReducer(editing(), {
      type: 'moveControlPoint',
      pointId: 'grid:1:1',
      position: { x: 70, y: 30 },
    })
    expect(warpSessionReducer(moved, { type: 'cancel' })).toEqual(initialWarpSessionState)
    expect(warpSessionReducer(moved, { type: 'targetChanged' })).toEqual(initialWarpSessionState)
    // 已空闲时切目标不产生多余状态。
    expect(warpSessionReducer(initialWarpSessionState, { type: 'targetChanged' })).toEqual(initialWarpSessionState)
  })

  it('refuses to enter applying without a draft', () => {
    expect(warpSessionReducer(initialWarpSessionState, { type: 'beginApply' }).status).toBe('idle')
  })
})

describe('isWarpResultFresh', () => {
  it('accepts a result matching the current draft revision', () => {
    const state = warpSessionReducer(editing(), {
      type: 'moveControlPoint',
      pointId: 'grid:1:1',
      position: { x: 70, y: 30 },
    })
    expect(isWarpResultFresh(state, {
      documentId: 'doc-1',
      layerId: 'layer-1',
      sourceRevision: 'asset-rev-1',
      warpRevision: state.draft!.warpRevision,
      algorithmVersion: state.draft!.algorithmVersion,
    })).toBe(true)
  })

  it('drops results for a superseded revision, another document or a closed session', () => {
    const state = warpSessionReducer(editing(), {
      type: 'moveControlPoint',
      pointId: 'grid:1:1',
      position: { x: 70, y: 30 },
    })
    const base = {
      documentId: 'doc-1',
      layerId: 'layer-1',
      sourceRevision: 'asset-rev-1',
      warpRevision: state.draft!.warpRevision,
      algorithmVersion: state.draft!.algorithmVersion,
    }
    expect(isWarpResultFresh(state, { ...base, warpRevision: base.warpRevision - 1 })).toBe(false)
    expect(isWarpResultFresh(state, { ...base, documentId: 'doc-2' })).toBe(false)
    expect(isWarpResultFresh(state, { ...base, layerId: 'layer-2' })).toBe(false)
    expect(isWarpResultFresh(state, { ...base, sourceRevision: 'asset-rev-2' })).toBe(false)
    expect(isWarpResultFresh(state, { ...base, algorithmVersion: 99 })).toBe(false)

    // 用户切走/取消后，在途结果不能再落到文档上。
    expect(isWarpResultFresh(warpSessionReducer(state, { type: 'cancel' }), base)).toBe(false)
    expect(isWarpResultFresh(warpSessionReducer(state, { type: 'targetChanged' }), base)).toBe(false)
  })
})

describe('canApplyWarp', () => {
  it('is false for an untouched grid and true after a real drag', () => {
    expect(canApplyWarp(editing())).toBe(false)
    const moved = warpSessionReducer(editing(), {
      type: 'moveControlPoint',
      pointId: 'grid:0:1',
      position: { x: -4, y: 40 },
    })
    expect(canApplyWarp(moved)).toBe(true)
    expect(canApplyWarp(initialWarpSessionState)).toBe(false)
  })
})

describe('WARP-04 candidate flow', () => {
  function gridCandidate(definition = draft(), confidence = 0.9) {
    return {
      kind: 'candidateWarp' as const,
      candidateId: 'cand-1',
      binding: { documentId: 'doc-1', baseRevision: 'doc-rev-1', layerId: 'layer-1', sourceAssetId: 'asset-1', sourceRevision: 'asset-rev-1' },
      provenance: { providerId: 'mock', runId: 'run-1', capabilityVersion: 1 },
      baseWarpRevision: definition.warpRevision,
      controlPoints: definition.controlPoints.map((point) => ({
        id: point.id,
        position: point.id === 'grid:1:1' ? { x: 70, y: 30 } : { ...point.position },
      })),
      confidence,
      status: 'preview' as const,
    }
  }

  it('holds a candidate without touching the draft', () => {
    const state = warpSessionReducer(editing(), { type: 'setCandidate', candidate: gridCandidate() })
    expect(state.candidate).not.toBeNull()
    // 挂起候选不得改动草稿：用户要先对比。
    expect(state.draft!.warpRevision).toBe(0)
    expect(state.draft!.controlPoints.find((point) => point.id === 'grid:1:1')!.position).toEqual({ x: 60, y: 40 })
  })

  it('accepts a candidate into the draft and clears it', () => {
    const withCandidate = warpSessionReducer(editing(), { type: 'setCandidate', candidate: gridCandidate() })
    const accepted = warpSessionReducer(withCandidate, { type: 'acceptCandidate' })
    expect(accepted.candidate).toBeNull()
    expect(accepted.draft!.controlPoints.find((point) => point.id === 'grid:1:1')!.position).toEqual({ x: 70, y: 30 })
    // 接受是一次真实编辑。
    expect(canApplyWarp(accepted)).toBe(true)
  })

  it('refuses a partial candidate rather than leaving stale positions', () => {
    const base = draft()
    const partial = { ...gridCandidate(), controlPoints: base.controlPoints.slice(0, 3) }
    const withCandidate = warpSessionReducer(editing(), { type: 'setCandidate', candidate: partial })
    const attempted = warpSessionReducer(withCandidate, { type: 'acceptCandidate' })
    expect(attempted.draft!.warpRevision).toBe(0)
  })

  it('never merges an asset candidate into the grid draft', () => {
    // candidateAsset 可能含模型补全内容，不是网格变形，不能写进网格草稿。
    const asset = {
      kind: 'candidateAsset' as const,
      candidateId: 'cand-asset',
      binding: { documentId: 'doc-1', baseRevision: 'doc-rev-1', layerId: 'layer-1', sourceAssetId: 'asset-1', sourceRevision: 'asset-rev-1' },
      provenance: { providerId: 'mock', runId: 'run-1', capabilityVersion: 1 },
      baseWarpRevision: 0,
      asset: { assetId: 'a', revision: 'r', width: 10, height: 10, mimeType: 'image/png' },
      mayContainGeneratedContent: true,
      confidence: 0.9,
      status: 'preview' as const,
    }
    const withCandidate = warpSessionReducer(editing(), { type: 'setCandidate', candidate: asset })
    const attempted = warpSessionReducer(withCandidate, { type: 'acceptCandidate' })
    expect(attempted.draft!.warpRevision).toBe(0)
  })

  it('drops the candidate on cancel and on target change', () => {
    const withCandidate = warpSessionReducer(editing(), { type: 'setCandidate', candidate: gridCandidate() })
    expect(warpSessionReducer(withCandidate, { type: 'cancel' }).candidate).toBeNull()
    expect(warpSessionReducer(withCandidate, { type: 'targetChanged' }).candidate).toBeNull()
  })

  it('ignores candidates outside an editing session', () => {
    const state = warpSessionReducer(initialWarpSessionState, { type: 'setCandidate', candidate: gridCandidate() })
    expect(state.candidate).toBeNull()
  })
})
