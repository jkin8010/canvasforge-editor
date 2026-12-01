// 0.3.0-alpha：变形/贴图入口判定与真实入口同源（菜单、图层右键菜单、动作注册表共用）。
import { describe, expect, it } from 'vitest'

import {
  checkLayerEntry,
  resolveEntryLayerId,
  textureEntryGate,
  warpEntryGate,
} from '../../src/react/actions/layer-entry.js'
import type { EditorContextValue } from '../../src/react/editor/editor-context.js'

type FakeDocument = {
  id?: string
  metadata?: { revision: number }
  canvas: { width: number; height: number }
  layers: Record<string, unknown>
  assets: Record<string, unknown>
  guides: unknown[]
}

type FakeContext = {
  document: FakeDocument
  editTarget: unknown
  selection: string[]
  processor: unknown
}

const CAPABLE = {
  capabilities: new Set(['local-warp', 'texture-composite']),
  localWarp: () => undefined,
  textureComposite: () => undefined,
}

function document(overrides: Partial<FakeDocument> = {}): FakeDocument {
  return {
    id: 'doc',
    metadata: { revision: 1 },
    canvas: { width: 8, height: 8 },
    layers: { a: { type: 'image', assetId: 'src' } },
    assets: { src: { width: 8, height: 8 } },
    guides: [],
    ...overrides,
  }
}

function context(overrides: Partial<FakeContext> = {}): EditorContextValue {
  return {
    document: document(),
    editTarget: null,
    selection: ['a'],
    processor: CAPABLE,
    ...overrides,
  } as unknown as EditorContextValue
}

describe('resolveEntryLayerId', () => {
  it('prefers the edit target and falls back to the first image layer in the selection', () => {
    const doc = document()
    expect(resolveEntryLayerId(context({ editTarget: { layerId: 'a', kind: 'content' }, selection: [] }))).toBe('a')
    // 选区里第一个不是图片：真实入口用 .find 找第一个图片图层，判定也必须用同一个。
    const withText = document({
      layers: { t: { type: 'text' }, a: { type: 'image', assetId: 'src' } },
    })
    expect(resolveEntryLayerId(context({ document: withText, selection: ['t', 'a'] }))).toBe('a')
    // 一个图片图层都没有：没有入口目标。
    expect(resolveEntryLayerId(context({ document: withText, selection: ['t'] }))).toBeUndefined()
    expect(doc.layers.a).toBeDefined()
  })
})

describe('checkLayerEntry', () => {
  it('reports every reason the real entry would reject for', () => {
    expect(checkLayerEntry(context(), 'missing')).toBe('noImageLayer')
    expect(checkLayerEntry(context({ document: document({ layers: { a: { type: 'text' } } }) }), 'a')).toBe('noImageLayer')
    expect(checkLayerEntry(context({ document: document({ layers: { a: { type: 'image', assetId: 'src', locked: true } } }) }), 'a')).toBe('layerLocked')
    expect(checkLayerEntry(context({ document: document({ layers: { a: { type: 'image', assetId: 'gone' } } }) }), 'a')).toBe('noSourceAsset')
    expect(checkLayerEntry(context({ document: document({ assets: { src: { width: 8, height: 8, mimeType: 'image/svg+xml' } } }) }), 'a')).toBe('svgSource')
    // 尺寸是资产元数据里的可选项：缺了就拒绝，不猜 0。
    expect(checkLayerEntry(context({ document: document({ assets: { src: {} } }) }), 'a')).toBe('noDimension')
    expect(checkLayerEntry(context(), 'a')).toBeUndefined()
  })
})

describe('entry gates', () => {
  it('opens warp only when both the capability and the optional method exist', () => {
    expect(warpEntryGate(context()).enabled).toBe(true)
    expect(warpEntryGate(context({ processor: null })).failure).toBe('unsupported')
    // 只声明 capability 却没实现 localWarp()：草稿开得出来、应用时才失败，必须在入口拦住。
    expect(warpEntryGate(context({ processor: { capabilities: new Set(['local-warp']) } })).failure).toBe('unsupported')
    expect(warpEntryGate(context({ processor: { localWarp: () => undefined, capabilities: new Set<string>() } })).failure).toBe('unsupported')
    expect(warpEntryGate(context({ selection: [] })).failure).toBe('noImageLayer')
  })

  it('reports the layer failure instead of a generic capability failure', () => {
    const locked = document({ layers: { a: { type: 'image', assetId: 'src', locked: true } } })
    const gate = warpEntryGate(context({ document: locked }), 'a')
    expect(gate.enabled).toBe(false)
    expect(gate.failure).toBe('layerLocked')
    // targetLayerId 覆盖选区：图层右键菜单判的是点中的那个图层。
    expect(textureEntryGate(context({ selection: [] }), 'a').enabled).toBe(true)
  })

  it('opens texture only when both the capability and the optional method exist', () => {
    expect(textureEntryGate(context()).enabled).toBe(true)
    expect(textureEntryGate(context({ processor: { capabilities: new Set(['texture-composite']) } })).failure).toBe('unsupported')
    expect(textureEntryGate(context({ processor: { textureComposite: () => undefined, capabilities: new Set<string>() } })).failure).toBe('unsupported')
  })

  it('never throws on a document that is missing the draft baseline fields', () => {
    // 这个 gate 在 render 期间被菜单调用：抛出去就是整条菜单栏白屏。
    const malformed = { canvas: { width: 8, height: 8 }, layers: { a: { type: 'image', assetId: 'src' } }, assets: { src: { width: 8, height: 8 } } }
    const gate = warpEntryGate(context({ document: malformed as unknown as FakeDocument }))
    expect(gate.enabled).toBe(false)
    expect(gate.layerId).toBe('a')
  })
})
