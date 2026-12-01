/**
 * WARP-02 集成层测试。
 *
 * 覆盖"能否进入 Warp"和"草稿是否还活着"这两类判断 —— 它们是防串图的关键：
 * 切文档/换图层/源资产被替换后，若草稿仍被视为有效，拖拽结果就会写到错误的图上。
 */

import { describe, expect, it } from 'vitest'

import { createEmptyDocument, type EditorDocument } from '../../src/core/index.js'
import {
  DEFAULT_WARP_COLUMNS,
  DEFAULT_WARP_ROWS,
  createWarpEntry,
  findSelectedControl,
  isWarpEditable,
  isWarpTargetAlive,
} from '../../src/react/warp/warp-integration.js'
import { initialWarpSessionState, warpSessionReducer } from '../../src/react/warp/warp-session.js'

function documentWithLayer(overrides: {
  mimeType?: string
  width?: number
  height?: number
} = {}): EditorDocument {
  const base = createEmptyDocument({ id: 'doc-1', name: 'Doc', width: 400, height: 300 })
  return {
    ...base,
    assets: {
      'asset-1': {
        id: 'asset-1',
        kind: 'image',
        mimeType: overrides.mimeType ?? 'image/png',
        source: { kind: 'host', assetId: 'asset-1' } as never,
        ...(overrides.width !== undefined ? { width: overrides.width } : { width: 200 }),
        ...(overrides.height !== undefined ? { height: overrides.height } : { height: 100 }),
        checksum: 'asset-rev-1',
      },
    },
    rootLayerIds: ['layer-1'],
    layers: {
      'layer-1': {
        id: 'layer-1',
        type: 'image',
        name: 'Image',
        parentId: null,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        size: { width: 200, height: 100 },
        transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0, y: 0 } },
        assetId: 'asset-1',
      },
    },
  }
}

describe('createWarpEntry', () => {
  it('builds a default 3x3 draft sized to the source asset', () => {
    const result = createWarpEntry(documentWithLayer(), 'layer-1')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.draft.columns).toBe(DEFAULT_WARP_COLUMNS)
    expect(result.draft.rows).toBe(DEFAULT_WARP_ROWS)
    expect(result.draft.controlPoints).toHaveLength(9)
    expect(result.draft.bounds).toEqual({ x: 0, y: 0, width: 200, height: 100 })
    // 恒等网格：当前位置等于源坐标。
    expect(result.draft.controlPoints.every((point) => point.position.x === point.source.x)).toBe(true)
    expect(result.identity).toMatchObject({
      documentId: 'doc-1',
      layerId: 'layer-1',
      sourceAssetId: 'asset-1',
      sourceRevision: 'asset-rev-1',
      baseRevision: '0',
    })
  })

  it('honours a custom grid density', () => {
    const result = createWarpEntry(documentWithLayer(), 'layer-1', { columns: 5, rows: 4 })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.draft.controlPoints).toHaveLength(20)
  })

  it('rejects a missing layer', () => {
    expect(createWarpEntry(documentWithLayer(), 'nope')).toEqual({ ok: false, reason: 'noLayer' })
    expect(createWarpEntry(documentWithLayer(), null)).toEqual({ ok: false, reason: 'noLayer' })
  })

  it('rejects locked layers so a warp cannot bypass the lock', () => {
    const doc = documentWithLayer()
    const locked: EditorDocument = {
      ...doc,
      layers: { 'layer-1': { ...(doc.layers['layer-1'] as never as object), locked: true } as never },
    }
    expect(createWarpEntry(locked, 'layer-1')).toEqual({ ok: false, reason: 'locked' })
  })

  it('rejects non-image layers instead of silently rasterizing them', () => {
    const doc = documentWithLayer()
    const text: EditorDocument = {
      ...doc,
      layers: {
        'layer-1': {
          ...(doc.layers['layer-1'] as never as object),
          type: 'text',
          text: 'hi',
          fontFamily: 'sans-serif',
          fontSize: 16,
          fill: { kind: 'solid', color: '#000' },
          align: 'left',
        } as never,
      },
    }
    expect(createWarpEntry(text, 'layer-1')).toEqual({ ok: false, reason: 'notImage' })
  })

  it('rejects assets without dimensions rather than guessing a grid size', () => {
    const doc = documentWithLayer()
    const noSize: EditorDocument = {
      ...doc,
      assets: { 'asset-1': { ...doc.assets['asset-1']!, width: undefined, height: undefined } },
    }
    expect(createWarpEntry(noSize, 'layer-1')).toEqual({ ok: false, reason: 'noDimension' })
  })

  it('rejects SVG sources that still need rasterizing', () => {
    expect(createWarpEntry(documentWithLayer({ mimeType: 'image/svg+xml' }), 'layer-1'))
      .toEqual({ ok: false, reason: 'svgSource' })
  })

  it('rejects a layer whose asset is missing', () => {
    const doc = documentWithLayer()
    const noAsset: EditorDocument = { ...doc, assets: {} }
    expect(createWarpEntry(noAsset, 'layer-1')).toEqual({ ok: false, reason: 'noAsset' })
  })
})

describe('isWarpTargetAlive', () => {
  function editing(document = documentWithLayer()) {
    const entry = createWarpEntry(document, 'layer-1')
    if (!entry.ok) throw new Error('fixture must be warpable')
    return warpSessionReducer(initialWarpSessionState, {
      type: 'begin',
      identity: entry.identity,
      draft: entry.draft,
    })
  }

  it('is trivially true without a session', () => {
    expect(isWarpTargetAlive(initialWarpSessionState, documentWithLayer())).toBe(true)
  })

  it('stays alive while document, layer and asset revision are unchanged', () => {
    const doc = documentWithLayer()
    expect(isWarpTargetAlive(editing(doc), doc)).toBe(true)
  })

  it('dies when the document is switched', () => {
    const state = editing()
    const other = { ...documentWithLayer(), id: 'doc-2' }
    expect(isWarpTargetAlive(state, other)).toBe(false)
  })

  it('dies when the layer is removed or no longer an image', () => {
    const state = editing()
    expect(isWarpTargetAlive(state, { ...documentWithLayer(), layers: {} })).toBe(false)

    const doc = documentWithLayer()
    const textLayer: EditorDocument = {
      ...doc,
      layers: { 'layer-1': { ...(doc.layers['layer-1'] as never as object), type: 'text' } as never },
    }
    expect(isWarpTargetAlive(state, textLayer)).toBe(false)
  })

  it('dies when the layer points at another asset', () => {
    const state = editing()
    const doc = documentWithLayer()
    const retargeted: EditorDocument = {
      ...doc,
      layers: { 'layer-1': { ...(doc.layers['layer-1'] as never as object), assetId: 'asset-2' } as never },
    }
    expect(isWarpTargetAlive(state, retargeted)).toBe(false)
  })

  it('dies when the source asset revision changes underneath the draft', () => {
    const state = editing()
    const doc = documentWithLayer()
    const replaced: EditorDocument = {
      ...doc,
      assets: { 'asset-1': { ...doc.assets['asset-1']!, checksum: 'asset-rev-2' } },
    }
    expect(isWarpTargetAlive(state, replaced)).toBe(false)
  })

  it('dies when the asset is deleted', () => {
    const state = editing()
    expect(isWarpTargetAlive(state, { ...documentWithLayer(), assets: {} })).toBe(false)
  })
})

describe('findSelectedControl / isWarpEditable', () => {
  function editing() {
    const entry = createWarpEntry(documentWithLayer(), 'layer-1')
    if (!entry.ok) throw new Error('fixture must be warpable')
    return warpSessionReducer(initialWarpSessionState, {
      type: 'begin',
      identity: entry.identity,
      draft: entry.draft,
    })
  }

  it('finds a control point by id', () => {
    const state = editing()
    const control = findSelectedControl(state.draft, 'grid:1:1')
    expect(control).toBeDefined()
    expect(control!.position).toEqual({ x: 100, y: 50 })
  })

  it('returns undefined for a missing or unknown id', () => {
    const state = editing()
    expect(findSelectedControl(state.draft, 'grid:9:9')).toBeUndefined()
    expect(findSelectedControl(state.draft, null)).toBeUndefined()
    expect(findSelectedControl(null, 'grid:0:0')).toBeUndefined()
  })

  it('only allows editing while the session is editing', () => {
    const state = editing()
    expect(isWarpEditable(state)).toBe(true)
    expect(isWarpEditable(warpSessionReducer(state, { type: 'cancel' }))).toBe(false)
    expect(isWarpEditable(warpSessionReducer(state, { type: 'beginApply' }))).toBe(false)
  })
})