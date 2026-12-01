import { describe, expect, it } from 'vitest'

import {
  WARP_ALGORITHM_VERSION,
  checkLocalWarpResultFreshness,
  computeLocalWarpAffectedArea,
  computeLocalWarpGeometryKey,
  createLocalWarpDefinition,
  createLocalWarpGridFromDefinition,
  isLocalWarpResultCurrent,
  toLocalWarpRevisionRef,
  validateLocalWarpDefinition,
  withLocalWarpControlPosition,
  withLocalWarpQuality,
  type CreateLocalWarpDefinitionInput,
  type LocalWarpControlPointInput,
  type LocalWarpDefinition,
  type LocalWarpRect,
} from '../../../src/core/warp/index.js'

/**
 * WARP-01 契约：revision / 过期 / 质量不影响几何 / 不可变更新。
 *
 * 这里断言的是「迟到结果必须被拒绝」与「质量档位只影响计算质量」两条冻结语义。
 */
const BOUNDS: LocalWarpRect = { x: 100, y: 80, width: 400, height: 300 }

function gridPoints(
  columns = 3,
  rows = 2,
  bounds: LocalWarpRect = BOUNDS,
): LocalWarpControlPointInput[] {
  const points: LocalWarpControlPointInput[] = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      points.push({
        id: `p-${column}-${row}`,
        column,
        row,
        source: {
          x: bounds.x + (bounds.width * column) / (columns - 1),
          y: bounds.y + (bounds.height * row) / (rows - 1),
        },
      })
    }
  }
  return points
}

function definitionInput(overrides: Partial<CreateLocalWarpDefinitionInput> = {}): CreateLocalWarpDefinitionInput {
  return {
    sourceAssetId: 'asset-9',
    sourceRevision: 'rev-3',
    documentId: 'doc-a',
    layerId: 'layer-1',
    space: 'layer',
    bounds: BOUNDS,
    columns: 3,
    rows: 2,
    controlPoints: gridPoints(),
    baseRevision: 'doc-rev-7',
    ...overrides,
  }
}

const definition = (overrides: Partial<CreateLocalWarpDefinitionInput> = {}): LocalWarpDefinition =>
  createLocalWarpDefinition(definitionInput(overrides))

describe('local warp geometry key — quality never changes geometry', () => {
  it('is identical across every quality combination', () => {
    const draft = definition({ previewQuality: 'draft', renderQuality: 'draft' })
    const high = definition({ previewQuality: 'high', renderQuality: 'high' })
    const mixed = withLocalWarpQuality(draft, { previewQuality: 'standard', renderQuality: 'high' })
    expect(computeLocalWarpGeometryKey(draft)).toBe(computeLocalWarpGeometryKey(high))
    expect(computeLocalWarpGeometryKey(draft)).toBe(computeLocalWarpGeometryKey(mixed))
  })

  it('keeps topology and affected bounds identical across quality levels', () => {
    const draft = definition({ previewQuality: 'draft', renderQuality: 'draft' })
    const high = definition({ previewQuality: 'high', renderQuality: 'high' })
    expect(createLocalWarpGridFromDefinition(draft)).toEqual(createLocalWarpGridFromDefinition(high))
    expect(computeLocalWarpAffectedArea(draft)).toEqual(computeLocalWarpAffectedArea(high))
  })

  it('does not include the mask or selection in the geometry key', () => {
    const plain = definition()
    const masked = definition({ maskAssetId: 'mask-1' })
    expect(computeLocalWarpGeometryKey(plain)).toBe(computeLocalWarpGeometryKey(masked))
  })

  it('does change when a control point actually moves', () => {
    const before = definition()
    const after = withLocalWarpControlPosition(before, 'p-1-0', { x: 320, y: 40 })
    expect(computeLocalWarpGeometryKey(after)).not.toBe(computeLocalWarpGeometryKey(before))
  })

  it('does change when the grid density or algorithm changes', () => {
    const base = definition()
    const denser = definition({ columns: 4, controlPoints: gridPoints(4, 2) })
    const fingerprinted = definition()
    expect(computeLocalWarpGeometryKey(denser)).not.toBe(computeLocalWarpGeometryKey(base))
    expect(computeLocalWarpGeometryKey({ ...fingerprinted, interpolation: 'thin-plate-spline' }))
      .not.toBe(computeLocalWarpGeometryKey(base))
  })

  it('is stable regardless of control point array order', () => {
    const ordered = definition()
    const shuffled = definition({ controlPoints: [...gridPoints()].reverse() })
    expect(computeLocalWarpGeometryKey(shuffled)).toBe(computeLocalWarpGeometryKey(ordered))
  })
})

describe('local warp revision updates', () => {
  it('bumps warpRevision when a control point moves, and only then', () => {
    const before = definition()
    const moved = withLocalWarpControlPosition(before, 'p-1-0', { x: 320, y: 40 })
    expect(moved.warpRevision).toBe(before.warpRevision + 1)
    expect(moved.controlPoints.find((point) => point.id === 'p-1-0')?.position).toEqual({ x: 320, y: 40 })
    // 原定义不被修改（不可变更新）。
    expect(before.controlPoints.find((point) => point.id === 'p-1-0')?.position).toEqual({ x: 300, y: 80 })
    // 位置没变或控制点不存在时返回原引用，不产生空事务。
    expect(withLocalWarpControlPosition(moved, 'p-1-0', { x: 320, y: 40 })).toBe(moved)
    expect(withLocalWarpControlPosition(before, 'missing', { x: 0, y: 0 })).toBe(before)
  })

  it('keeps a moved definition valid', () => {
    const moved = withLocalWarpControlPosition(definition(), 'p-2-1', { x: 900, y: 700 })
    expect(validateLocalWarpDefinition(moved).ok).toBe(true)
  })

  it('withLocalWarpQuality only touches the quality fields', () => {
    const before = definition()
    const after = withLocalWarpQuality(before, { renderQuality: 'standard' })
    expect(after.renderQuality).toBe('standard')
    expect(after.previewQuality).toBe(before.previewQuality)
    expect(computeLocalWarpGeometryKey(after)).toBe(computeLocalWarpGeometryKey(before))
  })
})

describe('local warp stale revision contract', () => {
  const requested = toLocalWarpRevisionRef(definition())

  it('accepts a result whose revision snapshot still matches', () => {
    expect(checkLocalWarpResultFreshness(requested, requested)).toEqual({ current: true })
    expect(isLocalWarpResultCurrent(requested, requested)).toBe(true)
  })

  it.each([
    ['document-changed', { documentId: 'doc-b' }],
    ['layer-changed', { layerId: 'layer-2' }],
    ['source-asset-changed', { sourceAssetId: 'asset-10' }],
    ['source-revision-changed', { sourceRevision: 'rev-4' }],
    ['selection-revision-changed', { selectionRevision: 'selection-rev-2' }],
    ['base-revision-changed', { baseRevision: 'doc-rev-8' }],
    ['algorithm-version-changed', { algorithmVersion: WARP_ALGORITHM_VERSION + 1 }],
    ['warp-revision-changed', { warpRevision: requested.warpRevision + 1 }],
  ] as const)('rejects when %s', (reason, change) => {
    expect(checkLocalWarpResultFreshness({ ...requested, ...change }, requested))
      .toEqual({ current: false, reason })
    expect(isLocalWarpResultCurrent({ ...requested, ...change }, requested)).toBe(false)
  })

  it('reports the first mismatch in the frozen precedence order', () => {
    const stale = {
      ...requested,
      documentId: 'doc-b',
      layerId: 'layer-2',
      sourceRevision: 'rev-4',
      warpRevision: 99,
    }
    expect(checkLocalWarpResultFreshness(stale, requested))
      .toEqual({ current: false, reason: 'document-changed' })
    expect(checkLocalWarpResultFreshness({ ...requested, sourceRevision: 'rev-4', warpRevision: 99 }, requested))
      .toEqual({ current: false, reason: 'source-revision-changed' })
    // 用户继续拖点 → 旧网格结果过期，即使源资产没变。
    expect(checkLocalWarpResultFreshness(
      { ...requested, warpRevision: 99 },
      { ...requested, warpRevision: 98 },
    )).toEqual({ current: false, reason: 'warp-revision-changed' })
  })

  it('captures the full revision snapshot from a definition', () => {
    const masked = definition({
      space: 'document-selection',
      bounds: { x: 0, y: 0, width: 960, height: 640 },
      controlPoints: gridPoints(3, 2, { x: 0, y: 0, width: 960, height: 640 }),
      selectionRevision: 'selection-rev-1',
      maskAssetId: 'mask-1',
    })
    expect(toLocalWarpRevisionRef(masked)).toEqual({
      documentId: 'doc-a',
      layerId: 'layer-1',
      sourceAssetId: 'asset-9',
      sourceRevision: 'rev-3',
      selectionRevision: 'selection-rev-1',
      baseRevision: 'doc-rev-7',
      algorithmVersion: WARP_ALGORITHM_VERSION,
      warpRevision: 0,
    })
  })

  it('treats an absent selection revision as equal to an absent one', () => {
    const plain = definition()
    const fresh = toLocalWarpRevisionRef(plain)
    expect(checkLocalWarpResultFreshness(fresh, toLocalWarpRevisionRef(definition()))).toEqual({ current: true })
  })
})