/**
 * WARP-02 应用编排测试。
 *
 * 应用是唯一会写文档的动作，因此每条失败分支都必须证明"文档没被写"：
 * revision 冲突、目标漂移、Processor 失败都只能返回原因并保留草稿。
 */

import { describe, expect, it, vi } from 'vitest'

import { createLocalWarpDefinition, type LocalWarpDefinition } from '../../src/core/index.js'
import type { AssetResult, ImageProcessor } from '../../src/processor/index.js'
import {
  applyWarpDraft,
  hasWarpGeometryChange,
  type WarpApplyHost,
} from '../../src/react/warp/warp-apply.js'
import {
  initialWarpSessionState,
  warpSessionReducer,
  type WarpSessionState,
} from '../../src/react/warp/warp-session.js'

const ASSET = { blob: new Blob(['x']), width: 64, height: 32, mimeType: 'image/png' }

function draft(overrides: { edgeMode?: 'clamp' | 'transparent'; maskAssetId?: string } = {}): LocalWarpDefinition {
  const controlPoints = []
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      const source = { x: (column / 2) * 64, y: (row / 2) * 32 }
      controlPoints.push({ id: `grid:${column}:${row}`, column, row, source })
    }
  }
  return createLocalWarpDefinition({
    sourceAssetId: 'asset-1',
    sourceRevision: 'asset-rev-1',
    documentId: 'doc-1',
    layerId: 'layer-1',
    space: 'layer',
    bounds: { x: 0, y: 0, width: 64, height: 32 },
    columns: 3,
    rows: 3,
    controlPoints,
    baseRevision: '7',
    edgeMode: overrides.edgeMode ?? 'clamp',
    ...(overrides.maskAssetId ? { maskAssetId: overrides.maskAssetId } : {}),
  })
}

const IDENTITY = {
  documentId: 'doc-1',
  layerId: 'layer-1',
  sourceAssetId: 'asset-1',
  sourceRevision: 'asset-rev-1',
  baseRevision: '7',
}

function started(definition = draft()): WarpSessionState {
  return warpSessionReducer(initialWarpSessionState, {
    type: 'begin',
    identity: IDENTITY,
    draft: definition,
  })
}

function moved(definition = draft()): WarpSessionState {
  return warpSessionReducer(started(definition), {
    type: 'moveControlPoint',
    pointId: 'grid:1:1',
    position: { x: 40, y: 20 },
  })
}

function host(overrides: Partial<WarpApplyHost> & { revision?: number } = {}): WarpApplyHost & {
  commit: ReturnType<typeof vi.fn>
} {
  let revision = overrides.revision ?? 7
  const commit = vi.fn(async () => { revision += 1 })
  return {
    currentRevision: () => revision,
    readAsset: async () => ASSET,
    commit,
    ...overrides,
  } as WarpApplyHost & { commit: ReturnType<typeof vi.fn> }
}

function processor(result: AssetResult | Error = {
  assetId: 'warped',
  blob: new Blob(['y']),
  width: 64,
  height: 32,
  mimeType: 'image/png',
}): ImageProcessor {
  return {
    version: 'test',
    capabilities: new Set(),
    initialize: async () => {},
    rasterize: async () => { throw new Error('unused') },
    applyFilter: async () => { throw new Error('unused') },
    previewChannel: async () => { throw new Error('unused') },
    applyMask: async () => { throw new Error('unused') },
    combineMasks: async () => { throw new Error('unused') },
    refineMask: async () => { throw new Error('unused') },
    localWarp: async () => {
      if (result instanceof Error) throw result
      return result
    },
  } as unknown as ImageProcessor
}

describe('applyWarpDraft — success', () => {
  it('commits exactly once and passes the warped asset to the host', async () => {
    const target = host()
    const outcome = await applyWarpDraft(moved(), processor(), target)
    expect(outcome).toEqual({ ok: true })
    expect(target.commit).toHaveBeenCalledTimes(1)
    expect(target.commit.mock.calls[0]![0]).toBe('layer-1')
  })

  it('forwards the mask when the draft is scoped to one', async () => {
    const readMask = vi.fn(async () => ASSET)
    const target = host({ readMask })
    const outcome = await applyWarpDraft(moved(draft({ maskAssetId: 'mask-1' })), processor(), target)
    expect(outcome).toEqual({ ok: true })
    expect(readMask).toHaveBeenCalledWith('mask-1')
  })
})

describe('applyWarpDraft — refuses without writing', () => {
  it('refuses when the session is not editing', async () => {
    const target = host()
    expect(await applyWarpDraft(initialWarpSessionState, processor(), target)).toEqual({ ok: false, reason: 'inactive' })
    expect(await applyWarpDraft(warpSessionReducer(moved(), { type: 'cancel' }), processor(), target))
      .toEqual({ ok: false, reason: 'inactive' })
    expect(target.commit).not.toHaveBeenCalled()
  })

  it('refuses when the document moved past the draft baseline', async () => {
    const target = host({ revision: 9 })
    const outcome = await applyWarpDraft(moved(), processor(), target)
    expect(outcome).toEqual({ ok: false, reason: 'staleRevision' })
    expect(target.commit).not.toHaveBeenCalled()
  })

  it('refuses when the draft target no longer matches the session identity', async () => {
    // 伪造一份"身份字段被改过"的草稿，模拟切换目标后残留的状态。
    const definition = { ...draft(), layerId: 'layer-2' }
    const target = host()
    const state = started(definition)
    expect(await applyWarpDraft(state, processor(), target)).toEqual({ ok: false, reason: 'targetChanged' })
    expect(target.commit).not.toHaveBeenCalled()
  })

  it('refuses when the source asset cannot be read', async () => {
    const target = host({ readAsset: async () => undefined })
    expect(await applyWarpDraft(moved(), processor(), target)).toEqual({ ok: false, reason: 'missingAsset' })
    expect(target.commit).not.toHaveBeenCalled()
  })

  it('refuses without a processor or without local-warp support', async () => {
    const target = host()
    expect(await applyWarpDraft(moved(), undefined, target)).toEqual({ ok: false, reason: 'unsupported' })

    const withoutWarp = processor()
    delete (withoutWarp as { localWarp?: unknown }).localWarp
    expect(await applyWarpDraft(moved(), withoutWarp, target)).toEqual({ ok: false, reason: 'unsupported' })
    expect(target.commit).not.toHaveBeenCalled()
  })

  it('refuses a non-clamp boundary mode instead of silently rendering differently', async () => {
    const target = host()
    const outcome = await applyWarpDraft(moved(draft({ edgeMode: 'transparent' })), processor(), target)
    expect(outcome).toEqual({ ok: false, reason: 'unsupported' })
    expect(target.commit).not.toHaveBeenCalled()
  })

  it('keeps the draft and reports the processor error', async () => {
    const target = host()
    const outcome = await applyWarpDraft(
      moved(),
      processor(new Error('[DEGENERATE_GRID] source cell has zero area')),
      target,
    )
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.reason).toBe('processorFailed')
    expect(outcome.message).toContain('DEGENERATE_GRID')
    expect(target.commit).not.toHaveBeenCalled()
  })

  it('maps an unsupported-ABI failure to unsupported rather than processorFailed', async () => {
    const target = host()
    const outcome = await applyWarpDraft(
      moved(),
      processor(new Error('Rust/WASM local-warp ABI is not available in this WASM module.')),
      target,
    )
    expect(outcome).toEqual(expect.objectContaining({ ok: false, reason: 'unsupported' }))
    expect(target.commit).not.toHaveBeenCalled()
  })
})

describe('hasWarpGeometryChange', () => {
  it('is false for an untouched grid and true after a drag', () => {
    expect(hasWarpGeometryChange(started().draft)).toBe(false)
    expect(hasWarpGeometryChange(moved().draft)).toBe(true)
    expect(hasWarpGeometryChange(null)).toBe(false)
  })
})