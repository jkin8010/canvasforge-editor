/**
 * `editSize: 'size'` 模式下，拖拽改变的是 `object.width/height` 而不是 `scale`。
 *
 * 缺陷背景：只有 text 图层会把尺寸变化写回 `layers[id].size`；
 * image / shape 只提交 transform，尺寸变化被丢弃，于是**松开鼠标后按旧尺寸回弹**
 * （表现成"无法缩放"）。
 */

import { describe, expect, it, vi } from 'vitest'

import { createEmptyDocument, type EditorDocument } from '../../../src/core/index.js'
import { createBrowserLeaferCanvasBridge } from '../../../src/engine/leafer/leafer-canvas-bridge.js'
import type { DocumentPatch } from '../../../src/engine/index.js'

interface FakeObject {
  x?: number
  y?: number
  width?: number
  height?: number
  scaleX?: number
  scaleY?: number
  rotation?: number
  skewX?: number
  skewY?: number
  flipX?: boolean
  flipY?: boolean
  data?: { layerId?: string }
  parent?: unknown
}

interface Harness {
  document: EditorDocument | undefined
  objectsByLayerId: Map<string, FakeObject>
  editor: { config?: { editSize?: string }; list: FakeObject[]; update: () => void }
  tree: unknown
  leafer: { forceRender: () => void }
  viewport: { zoom: number; pan: { x: number; y: number } }
  commitEditorTransforms(options: { snap?: boolean }): boolean
  subscribe(event: 'interactionCommitted', listener: (payload: { patches: DocumentPatch[] }) => void): () => void
}

function createDocument(): EditorDocument {
  const document = createEmptyDocument({ id: 'resize', name: 'Resize', width: 800, height: 600 })
  document.layers = {
    img: {
      id: 'img', type: 'image', name: 'Img', parentId: null, assetId: 'asset',
      size: { width: 160, height: 120 }, opacity: 1, blendMode: 'normal', visible: true, locked: false,
      transform: { x: 100, y: 80, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
    } as never,
  }
  document.rootLayerIds = ['img']
  return document
}

function createHarness(editSize: 'size' | 'scale' = 'size'): Harness {
  const bridge = createBrowserLeaferCanvasBridge() as unknown as Harness
  bridge.document = createDocument()
  bridge.viewport = { zoom: 1, pan: { x: 0, y: 0 } }
  bridge.tree = {}
  bridge.leafer = { forceRender: () => {} }
  bridge.objectsByLayerId = new Map<string, FakeObject>([
    ['img', {
      x: 100, y: 80, width: 160, height: 120, scaleX: 1, scaleY: 1, rotation: 0,
      skewX: 0, skewY: 0, flipX: false, flipY: false, data: { layerId: 'img' },
    }],
  ])
  bridge.editor = {
    config: { editSize },
    list: [bridge.objectsByLayerId.get('img')!],
    update: vi.fn(),
  }
  return bridge
}

describe('image layer resize commit', () => {
  it('writes the dragged size back for an image layer in size mode', () => {
    // 这是"松开鼠标回弹"的核心回归：尺寸必须落到文档上，否则重绘会回到旧尺寸。
    const bridge = createHarness('size')
    const object = bridge.objectsByLayerId.get('img')!
    object.width = 248
    object.height = 183

    const committed: DocumentPatch[][] = []
    bridge.subscribe('interactionCommitted', (payload) => committed.push(payload.patches))

    const result = bridge.commitEditorTransforms({ snap: false })
    expect(result).toBe(true)

    const sizePatch = committed.flat().find((patch) => patch.path[1] === 'img' && patch.path[2] === 'size')
    expect(sizePatch, 'expected a size patch for the image layer').toBeDefined()
    // `DocumentPatch` 是可辨识联合：先收到 `replace` 分支再读 value。
    if (sizePatch?.op !== 'replace') throw new Error('size patch must be a replace op')
    const size = sizePatch.value as { width: number; height: number }
    expect(size.width).toBe(248)
    expect(size.height).toBe(183)
  })

  it('does not emit a size patch in scale mode', () => {
    // scale 模式下尺寸由 transform.scaleX 表达，写 size 会双重缩放。
    const bridge = createHarness('scale')
    const object = bridge.objectsByLayerId.get('img')!
    object.width = 248
    object.scaleX = 1.55

    const committed: DocumentPatch[][] = []
    bridge.subscribe('interactionCommitted', (payload) => committed.push(payload.patches))
    bridge.commitEditorTransforms({ snap: false })

    const sizePatch = committed.flat().find((patch) => patch.path[2] === 'size')
    expect(sizePatch).toBeUndefined()
  })
})
