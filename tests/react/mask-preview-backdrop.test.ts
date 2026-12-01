/**
 * MASK-PREVIEW-02：文档底图的**纯逻辑**部分。
 *
 * 真正的像素合成在浏览器里完成（已有 E2E）；这里锁住两件最容易出错的事：
 * 1. 底图必须**排除**当前编辑图层（否则该图层被叠加两次）；
 * 2. 缓存键必须能正确失效，但**不能**包含时间戳之类的易变因素（200ms 轮询下会每轮重算）。
 */

import { describe, expect, it } from 'vitest'

import { createEmptyDocument, type EditorDocument } from '../../src/core/index.js'
import {
  backgroundLayerIds,
  maskPreviewBackdropKey,
} from '../../src/react/plugins/builtin/mask-preview-backdrop.js'

function documentWithLayers(
  layers: Array<{ id: string; type: 'image' | 'shape' | 'text' | 'group'; visible?: boolean }>,
): EditorDocument {
  const base = createEmptyDocument({ id: 'doc-1', name: 'Doc', width: 200, height: 100 })
  const record: Record<string, unknown> = {}
  for (const layer of layers) {
    record[layer.id] = {
      id: layer.id,
      type: layer.type,
      name: layer.id,
      parentId: null,
      visible: layer.visible ?? true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      size: { width: 200, height: 100 },
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
      ...(layer.type === 'image' ? { assetId: 'asset-1' } : {}),
    }
  }
  return { ...base, layers: record as never } as EditorDocument
}

describe('backgroundLayerIds', () => {
  it('excludes the layer being edited so it is not composited twice', () => {
    const document = documentWithLayers([
      { id: 'bottom', type: 'image' },
      { id: 'edited', type: 'image' },
    ])
    expect(backgroundLayerIds(document, 'edited')).toEqual(['bottom'])
  })

  it('keeps shapes and texts as background layers', () => {
    const document = documentWithLayers([
      { id: 'edited', type: 'image' },
      { id: 'shape', type: 'shape' },
      { id: 'text', type: 'text' },
    ])
    expect(backgroundLayerIds(document, 'edited')).toEqual(['shape', 'text'])
  })

  it('skips hidden layers', () => {
    const document = documentWithLayers([
      { id: 'hidden', type: 'image', visible: false },
      { id: 'visible', type: 'image' },
      { id: 'edited', type: 'image' },
    ])
    expect(backgroundLayerIds(document, 'edited')).toEqual(['visible'])
  })

  it('returns undefined when nothing remains, so the caller falls back', () => {
    // 只有一个图层（就是被编辑的那个）⇒ 没有底图可言，必须返回 undefined
    // 而不是空数组（空数组会被当作"合成为空"）。
    expect(backgroundLayerIds(documentWithLayers([{ id: 'edited', type: 'image' }]), 'edited')).toBeUndefined()
    expect(backgroundLayerIds(documentWithLayers([]), 'edited')).toBeUndefined()
  })

  it('skips group layers, which are expanded by the compositor', () => {
    const document = documentWithLayers([
      { id: 'group', type: 'group' },
      { id: 'child', type: 'image' },
      { id: 'edited', type: 'image' },
    ])
    expect(backgroundLayerIds(document, 'edited')).toEqual(['child'])
  })
})

describe('maskPreviewBackdropKey', () => {
  const document = documentWithLayers([
    { id: 'bottom', type: 'image' },
    { id: 'edited', type: 'image' },
  ])

  it('changes when the document revision changes', () => {
    const next = { ...document, metadata: { ...document.metadata, revision: 5 } } as EditorDocument
    expect(maskPreviewBackdropKey(next, 'edited')).not.toBe(maskPreviewBackdropKey(document, 'edited'))
  })

  it('changes when a different layer is edited', () => {
    expect(maskPreviewBackdropKey(document, 'edited')).not.toBe(maskPreviewBackdropKey(document, 'bottom'))
  })

  it('changes when the canvas size changes', () => {
    const resized = { ...document, canvas: { ...document.canvas, width: 400 } } as EditorDocument
    expect(maskPreviewBackdropKey(resized, 'edited')).not.toBe(maskPreviewBackdropKey(document, 'edited'))
  })

  it('is stable across calls, so the 200ms poll does not recompute needlessly', () => {
    // 关键性质：同一状态下必须给出同一个键。若这里不稳定，预览会每轮重算整张底图。
    expect(maskPreviewBackdropKey(document, 'edited')).toBe(maskPreviewBackdropKey(document, 'edited'))
  })
})
