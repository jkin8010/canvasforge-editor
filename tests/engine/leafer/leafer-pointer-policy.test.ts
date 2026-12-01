import { describe, expect, it, vi } from 'vitest'
import { createEmptyDocument, type EditorDocument } from '../../../src/core/index.js'
import { createBrowserLeaferCanvasBridge } from '../../../src/engine/leafer/leafer-canvas-bridge.js'
import type { DocumentPatch } from '../../../src/engine/index.js'

type FakeObject = {
  selected?: boolean
  hittable?: boolean
  draggable?: boolean
  selectable?: boolean
}

type BridgeHarness = {
  document: EditorDocument | undefined
  objectsByLayerId: Map<string, FakeObject>
  selectedLayerIds: string[]
  tree: { hitChildren?: boolean }
  leafer: { forceRender: () => void }
  editor: {
    visible?: boolean
    hittable?: boolean
    config?: { editSize?: string }
    list: FakeObject[]
    cancel: () => void
    select: (items: FakeObject[]) => void
    update: ReturnType<typeof vi.fn>
  }
  setSelection(ids: readonly string[]): void
  syncSelection(ids: readonly string[]): void
  setResizeMode(mode: 'size' | 'scale'): void
  subscribe<E extends 'resizeModeChanged'>(event: E, listener: (payload: { mode: 'size' | 'scale' }) => void): () => void
  applyPatches(document: EditorDocument, patches: readonly DocumentPatch[]): Promise<boolean>
}

function createDocument(): EditorDocument {
  const document = createEmptyDocument({ id: 'pointer-policy', name: 'Pointer', width: 400, height: 300 })
  const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  document.layers = {
    a: {
      id: 'a', type: 'shape', shape: 'rectangle', name: 'A', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over',
      size: { width: 100, height: 80 }, transform: { ...transform },
      fill: { kind: 'solid', color: '#ffffff' },
    },
    b: {
      id: 'b', type: 'shape', shape: 'rectangle', name: 'B', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over',
      size: { width: 100, height: 80 }, transform: { ...transform },
      fill: { kind: 'solid', color: '#ffffff' },
    },
    locked: {
      id: 'locked', type: 'shape', shape: 'rectangle', name: 'Locked', parentId: null,
      visible: true, locked: true, opacity: 1, blendMode: 'source-over',
      size: { width: 100, height: 80 }, transform: { ...transform },
      fill: { kind: 'solid', color: '#ffffff' },
    },
  }
  document.rootLayerIds = ['a', 'b', 'locked']
  return document
}

function createHarness(options: { onSelect?: (harness: BridgeHarness) => void } = {}): BridgeHarness {
  const bridge = createBrowserLeaferCanvasBridge() as unknown as BridgeHarness
  bridge.document = createDocument()
  bridge.objectsByLayerId = new Map<string, FakeObject>([
    ['a', {}],
    ['b', {}],
    ['locked', {}],
  ])
  bridge.selectedLayerIds = []
  bridge.tree = { hitChildren: true }
  bridge.leafer = { forceRender: () => {} }
  bridge.editor = {
    visible: false,
    hittable: false,
    config: { editSize: 'size' },
    list: [],
    cancel: () => { bridge.editor.list = [] },
    select: (items: FakeObject[]) => {
      bridge.editor.list = items
      options.onSelect?.(bridge)
    },
    update: vi.fn(),
  }
  return bridge
}

const objectOf = (bridge: BridgeHarness, id: string): FakeObject => bridge.objectsByLayerId.get(id)!

describe('Leafer canvas bridge pointer policy', () => {
  it('keeps every unlocked layer hittable and draggable so direct pointer interaction keeps working', () => {
    // Deliberately NOT restricting `draggable` to the current selection:
    // Leafer's box select is gated on `!editor.editing` as well, so narrowing
    // `draggable` does not enable a marquee from an object surface, while it
    // does disable dragging an unselected object (verified on the playground).
    const bridge = createHarness()
    bridge.setSelection(['a'])

    expect(objectOf(bridge, 'a').selected).toBe(true)
    expect(objectOf(bridge, 'b').selected).toBe(false)
    expect(objectOf(bridge, 'a').hittable).toBe(true)
    expect(objectOf(bridge, 'b').hittable).toBe(true)
    expect(objectOf(bridge, 'a').draggable).toBe(true)
    expect(objectOf(bridge, 'b').draggable).toBe(true)

    expect(objectOf(bridge, 'locked').hittable).toBe(false)
    expect(objectOf(bridge, 'locked').draggable).toBe(false)

    bridge.syncSelection(['b'])
    expect(objectOf(bridge, 'a').selected).toBe(false)
    expect(objectOf(bridge, 'b').selected).toBe(true)
    expect(objectOf(bridge, 'a').draggable).toBe(true)
    expect(objectOf(bridge, 'b').draggable).toBe(true)
  })

  it('never leaves the root tree layer non-hittable after an editor target change', () => {
    // Leafer's EditSelect.checkDeepSelect opens ancestors whose hitChildren is
    // false and checkOpenedGroups closes them again, which would write
    // hitChildren = false back onto the root tree layer and permanently kill
    // click select and marquee.
    const bridge = createHarness({
      onSelect: (harness) => { harness.tree.hitChildren = false },
    })
    bridge.setSelection(['a'])
    expect(bridge.tree.hitChildren).toBe(true)

    const cancelling = createHarness({
      onSelect: () => {},
    })
    cancelling.editor.cancel = () => { cancelling.tree.hitChildren = false }
    cancelling.setSelection([])
    expect(cancelling.tree.hitChildren).toBe(true)
  })

  it('keeps the editor enabled for an empty selection and cancels its target instead', () => {
    const bridge = createHarness()
    bridge.setSelection(['a'])
    expect(bridge.editor.visible).toBe(true)
    expect(bridge.editor.hittable).toBe(true)

    bridge.setSelection([])
    expect(bridge.editor.visible).toBe(true)
    expect(bridge.editor.hittable).toBe(true)
    expect(bridge.editor.list).toEqual([])
  })
})

describe('Leafer canvas bridge editor overlay refresh', () => {
  it('refreshes Leafer\'s official editor overlay synchronously for geometry patches', async () => {
    // The overlay resize controls are hit-tested by the *next* pointer event, so
    // a transform/size commit must refresh the official editor overlay
    // (`Editor.update()`, mixed in from TransformTool) before returning instead
    // of deferring it to the scheduled animation frame.
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback)
      return frames.length
    })
    try {
      const bridge = createHarness()
      const next = createDocument()
      const transform = { ...next.layers.a!.transform, x: 50, y: 25 }
      next.layers.a = { ...next.layers.a!, transform }

      const applied = await bridge.applyPatches(next, [
        { op: 'replace', path: ['layers', 'a', 'transform'], value: transform },
      ])

      expect(applied).toBe(true)
      expect(bridge.editor.update).toHaveBeenCalledTimes(1)
      // The scheduled frame only carries the (non-editor) render bookkeeping.
      expect(frames).toHaveLength(1)
      expect(objectOf(bridge, 'a')).toMatchObject({ x: 50, y: 25 })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('Leafer canvas bridge resize mode', () => {
  it('updates editSize and emits resizeModeChanged only when the mode changes', () => {
    const bridge = createHarness()
    const listener = vi.fn()
    bridge.subscribe('resizeModeChanged', listener)

    bridge.setResizeMode('scale')
    expect(bridge.editor.config?.editSize).toBe('scale')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith({ mode: 'scale' })

    // Same mode again is a no-op: the UI must not show a second toast.
    bridge.setResizeMode('scale')
    expect(listener).toHaveBeenCalledTimes(1)

    bridge.setResizeMode('size')
    expect(bridge.editor.config?.editSize).toBe('size')
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
