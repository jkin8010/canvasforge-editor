import { describe, expect, it } from 'vitest'

import {
  checkSelectionResultFreshness,
  isSelectionResultCurrent,
  type SelectionComputeTarget,
} from '../../../src/core/selection/index.js'

/**
 * CUT-01A 契约：迟到结果必须被拒绝。
 * 换文档 / 换层 / 换源资产 / revision 变化 / 旧请求的结果一律不得提交。
 */
const target = (overrides: Partial<SelectionComputeTarget> = {}): SelectionComputeTarget => ({
  requestId: 'request-7',
  documentId: 'doc-a',
  layerId: 'layer-1',
  sourceAssetId: 'asset-9',
  sourceRevision: 'rev-3',
  ...overrides,
})

describe('selection result freshness', () => {
  it('accepts a result that still matches the current target', () => {
    expect(checkSelectionResultFreshness(target(), target())).toEqual({ accepted: true })
    expect(isSelectionResultCurrent(target(), target())).toBe(true)
  })

  it('rejects a superseded request even when the target is unchanged', () => {
    expect(checkSelectionResultFreshness(target({ requestId: 'request-6' }), target()))
      .toEqual({ accepted: false, reason: 'request-superseded' })
  })

  it.each([
    ['document-changed', { documentId: 'doc-b' }],
    ['layer-changed', { layerId: 'layer-2' }],
    ['source-asset-changed', { sourceAssetId: 'asset-10' }],
    ['source-revision-changed', { sourceRevision: 'rev-4' }],
  ] as const)('rejects when %s', (reason, change) => {
    expect(checkSelectionResultFreshness(target(change), target()))
      .toEqual({ accepted: false, reason })
    expect(isSelectionResultCurrent(target(change), target())).toBe(false)
  })

  it('reports the first mismatch in the frozen precedence order', () => {
    const stale = target({ requestId: 'request-6', documentId: 'doc-b', layerId: 'layer-2' })
    expect(checkSelectionResultFreshness(stale, target())).toEqual({ accepted: false, reason: 'request-superseded' })
    const differentDocument = target({ documentId: 'doc-b', layerId: 'layer-2', sourceRevision: 'rev-4' })
    expect(checkSelectionResultFreshness(differentDocument, target())).toEqual({ accepted: false, reason: 'document-changed' })
  })
})
