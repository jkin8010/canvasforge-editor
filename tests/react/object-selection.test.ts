import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import {
  ObjectSelectionProviderRegistry,
  classifyObjectSelectionConfidence,
  createObjectSelectionDraftPreview,
  objectSelectionDiscardReason,
  objectSelectionRevision,
  type ObjectSelectionProvider,
  type ObjectSelectionRequest,
} from '../../src/react/selection/object-selection.js'
import { DOCUMENT_SCOPE_LAYER_ID } from '../../src/react/selection/selection-marquee.js'
import { createSelectionRaster } from '../../src/core/selection/index.js'
import {
  createMockObjectSelectionProvider,
  ellipseCoverage,
  roundedBoxCoverage,
} from '../../playground/object-selection-mock.js'

/** CUT-05：Object Selection Provider 契约/注册表/Mock 确定性/候选→draft 两作用域/过期与取消。 */

function provider(id: string, label = id): ObjectSelectionProvider {
  return {
    id,
    label,
    supports: () => true,
    async select() {
      return {
        ok: true,
        candidate: {
          coverage: createSelectionRaster(2, 2),
          confidence: 0.9,
          source: { providerId: id, model: 'test', revision: '' },
        },
      }
    },
  }
}

function request(width = 8, height = 8): ObjectSelectionRequest {
  return {
    documentId: 'doc',
    revision: '1',
    scope: { kind: 'all-layers', layerIds: [] },
    image: { width, height, data: new Uint8ClampedArray(width * height * 4) },
    prompt: { kind: 'point', point: { x: 4, y: 4 } },
  }
}

describe('object selection provider registry (CUT-05)', () => {
  it('registers in order, unregisters idempotently and rejects duplicate ids', () => {
    const registry = new ObjectSelectionProviderRegistry()
    const seen: string[] = []
    const unsubscribe = registry.subscribe(() => seen.push(registry.list().map((entry) => entry.id).join(',')))
    const first = provider('a')
    const removeA = registry.register(first)
    registry.register(provider('b'))
    expect(registry.list().map((entry) => entry.id)).toEqual(['a', 'b'])
    expect(seen).toEqual(['a', 'a,b'])
    expect(() => registry.register(provider('a'))).toThrow(/Duplicate/)
    removeA()
    removeA()
    expect(registry.list().map((entry) => entry.id)).toEqual(['b'])
    expect(registry.get('a')).toBeUndefined()
    expect(registry.get('b')?.label).toBe('b')
    unsubscribe()
  })

  it('exposes an empty list and undefined providers when nothing is registered (unavailable path)', () => {
    const registry = new ObjectSelectionProviderRegistry()
    expect(registry.list()).toEqual([])
    expect(registry.get('missing')).toBeUndefined()
    expect(registry.get(null)).toBeUndefined()
  })
})

describe('object selection state helpers', () => {
  it('classifies confidence against the frozen threshold', () => {
    expect(classifyObjectSelectionConfidence(0.9)).toBe('ready')
    expect(classifyObjectSelectionConfidence(0.5)).toBe('ready')
    expect(classifyObjectSelectionConfidence(0.3)).toBe('low-confidence')
    expect(classifyObjectSelectionConfidence(Number.NaN)).toBe('low-confidence')
  })

  it('discards aborted, superseded and expired results', () => {
    const base = { aborted: false, requestSeq: 2, currentSeq: 2, requestRevision: '1', currentRevision: '1' }
    expect(objectSelectionDiscardReason(base)).toBeNull()
    expect(objectSelectionDiscardReason({ ...base, aborted: true })).toBe('cancelled')
    expect(objectSelectionDiscardReason({ ...base, currentSeq: 3 })).toBe('cancelled')
    expect(objectSelectionDiscardReason({ ...base, currentRevision: '2' })).toBe('expired')
  })

  it('reads the document revision from metadata', () => {
    const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 8, height: 8, background: '#ffffff' })
    expect(objectSelectionRevision(document)).toBe(String(document.metadata.revision ?? ''))
    document.metadata.revision = 7
    expect(objectSelectionRevision(document)).toBe('7')
  })
})

describe('object selection candidate → draft preview', () => {
  const coverage = createSelectionRaster(8, 8, new Array<number>(64).fill(255))

  it('wraps the candidate into a document-scope draft preview with an empty base', () => {
    const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 8, height: 8, background: '#ffffff' })
    const preview = createObjectSelectionDraftPreview({ document, editTarget: null, coverage })
    expect(preview.target).toEqual({
      documentId: 'doc',
      layerId: DOCUMENT_SCOPE_LAYER_ID,
      sourceAssetId: 'doc:selection',
      sourceRevision: '',
    })
    expect(preview.base.width).toBe(8)
    expect(preview.base.height).toBe(8)
    // base 必须全 0：候选只进预览，绝不覆盖已确认选区。
    expect([...preview.base.coverage].every((value) => value === 0)).toBe(true)
    expect([...preview.coverage.coverage]).toEqual([...coverage.coverage])
  })

  it('resamples the candidate into the mask asset space for mask edit targets', () => {
    const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 8, height: 8, background: '#ffffff' })
    document.assets.subject = { id: 'subject', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 8 }
    document.assets.mask = { id: 'mask', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 4, height: 4 }
    const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
    document.layers.subject = {
      id: 'subject', type: 'image', name: 'S', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 8, height: 8 }, transform: { ...transform }, assetId: 'subject',
      mask: { id: 'mask-ref', assetId: 'mask', inverted: false, enabled: true, revision: { sourceRevision: 'rev-mask' } },
    } as never
    document.rootLayerIds = ['subject']
    const preview = createObjectSelectionDraftPreview({
      document,
      editTarget: { layerId: 'subject', kind: 'mask' },
      coverage,
    })
    expect(preview.target).toEqual({
      documentId: 'doc',
      layerId: 'subject',
      sourceAssetId: 'mask',
      sourceRevision: 'rev-mask',
    })
    expect(preview.base.width).toBe(4)
    expect(preview.base.height).toBe(4)
    expect([...preview.base.coverage].every((value) => value === 0)).toBe(true)
    expect(preview.coverage.width).toBe(4)
    expect(preview.coverage.height).toBe(4)
    expect(preview.coverage.coverage[0]).toBe(255)
  })
})

describe('mock object selection providers (playground only, deterministic)', () => {
  it('is deterministic for the same prompt and yields point/box coverage goldens', () => {
    const first = ellipseCoverage(64, 64, { x: 32, y: 32 }, 20)
    const second = ellipseCoverage(64, 64, { x: 32, y: 32 }, 20)
    expect([...first.coverage]).toEqual([...second.coverage])
    // 中心 = 255；远处 = 0；AA 边缘 = 部分覆盖（既不是 0 也不是 255）。
    expect(first.coverage[32 * 64 + 32]).toBe(255)
    expect(first.coverage[0]).toBe(0)
    let partial = 0
    for (const value of first.coverage) if (value > 0 && value < 255) partial += 1
    expect(partial).toBeGreaterThan(0)

    const box = roundedBoxCoverage(64, 64, { x: 16, y: 16, width: 32, height: 32 }, 8)
    expect(box.coverage[32 * 64 + 32]).toBe(255)
    expect(box.coverage[0]).toBe(0)
    // 圆角外角：在矩形包围盒内但在圆角之外 ⇒ 0。
    expect(box.coverage[17 * 64 + 17]).toBe(0)
  })

  it('returns confidence/source metadata and honours failed/cancelled outcomes', async () => {
    const ok = createMockObjectSelectionProvider({ id: 'mock', label: 'Mock', confidence: 0.9, behavior: 'ok' })
    const result = await ok.select(request(), new AbortController().signal)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.candidate.confidence).toBe(0.9)
      expect(result.candidate.source.providerId).toBe('mock')
      expect(result.candidate.coverage.width).toBe(8)
    }
    const failing = createMockObjectSelectionProvider({ id: 'fail', label: 'Fail', confidence: 0.9, behavior: 'fail' })
    const failure = await failing.select(request(), new AbortController().signal)
    expect(failure.ok).toBe(false)
    if (!failure.ok) expect(failure.failure.kind).toBe('failed')

    const slow = createMockObjectSelectionProvider({ id: 'slow', label: 'Slow', confidence: 0.9, behavior: 'slow', delayMs: 50 })
    const controller = new AbortController()
    const pending = slow.select(request(), controller.signal)
    controller.abort()
    const cancelled = await pending
    expect(cancelled.ok).toBe(false)
    if (!cancelled.ok) expect(cancelled.failure.kind).toBe('cancelled')
  })
})

describe('置信度阈值可由参数栏调整（CUT-05-FIX）', () => {
  it('阈值为 0–1 时按当前阈值分类', () => {
    expect(classifyObjectSelectionConfidence(0.3, 0.2)).toBe('ready')
    expect(classifyObjectSelectionConfidence(0.3, 0.8)).toBe('low-confidence')
    expect(classifyObjectSelectionConfidence(0.3, 0.3)).toBe('ready')
    // 越界阈值**夹紧到 [0,1]**：2 ⇒ 1（0.9 不够 ⇒ low-confidence），-1 ⇒ 0（⇒ ready）；
    // NaN 回退默认阈值 0.5。
    expect(classifyObjectSelectionConfidence(0.9, 2)).toBe('low-confidence')
    expect(classifyObjectSelectionConfidence(0.9, -1)).toBe('ready')
    expect(classifyObjectSelectionConfidence(0.4, Number.NaN)).toBe('low-confidence')
  })
})
