import { describe, expect, it, vi } from 'vitest'
import { createEmptyDocument, type EditorDocument } from '../../../src/core/index.js'
import { applyDocumentPatches } from '../../../src/core/document/apply-document-patches.js'
import { createEngineFactory, type DocumentPatch } from '../../../src/engine/index.js'
import { LeaferEngine } from '../../../src/engine/leafer/leafer-engine.js'
import { createBrowserLeaferCanvasBridge } from '../../../src/engine/leafer/leafer-canvas-bridge.js'
import { defineEngineContractTests } from '../../../src/testing/index.js'
import { FakeLeaferCanvasBridge } from './fake-leafer-bridge.js'

defineEngineContractTests('leafer', {
  factory: createEngineFactory(() => new LeaferEngine({
    createBridge: () => new FakeLeaferCanvasBridge(),
  })),
  createContainer: () => ({
    appendChild() {},
    removeChild() {},
  }) as unknown as HTMLElement,
})

describe('LeaferCanvasBridge unmount ordering', () => {
  /*
   * 回归：曾经在 unmount 里先把 this.leafer 置空、再 leafer.destroy()。
   * destroy() 会 clear → removeAll → 派发事件，期间回调若走 requiresLeafer()
   * 就抛 "Leafer canvas is not mounted"（宿主侧表现为打开图片后控制台报错）。
   */
  it('keeps the leafer instance reachable while it is being destroyed', async () => {
    const observed: Array<boolean> = []
    const bridge = createBrowserLeaferCanvasBridge() as unknown as {
      leafer: { destroy: () => void } | undefined
      unmount(): Promise<void>
      requireLeafer(): { forceRender: () => void }
    }
    // destroy 期间模拟一个回调回头访问实例（destroy → clear → 事件 → 渲染路径）
    bridge.leafer = {
      destroy: () => {
        let reachable = true
        try {
          bridge.requireLeafer()
        } catch {
          reachable = false
        }
        observed.push(reachable)
      },
    }

    await bridge.unmount()

    expect(observed).toEqual([true])
    expect(bridge.leafer).toBeUndefined()
  })

  it('drops a queued render frame instead of throwing after unmount', async () => {
    let renderCallback: FrameRequestCallback | undefined
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      renderCallback = callback
      return 1
    })
    const bridge = createBrowserLeaferCanvasBridge() as unknown as {
      leafer: { forceRender: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> } | undefined
      unmount(): Promise<void>
      scheduleRender(updateEditor?: boolean, forceRender?: boolean): void
    }
    bridge.leafer = { forceRender: vi.fn(), destroy: vi.fn() }
    // 直接排一帧，然后在帧回调执行前卸载
    bridge.scheduleRender(true, true)
    await bridge.unmount()
    expect(() => renderCallback?.(0)).not.toThrow()
    expect(bridge.leafer).toBeUndefined()
    vi.unstubAllGlobals()
  })
})

describe('LeaferEngine incremental projection', () => {
  it('does not force a full canvas render for incremental stroke appearance patches', async () => {
    let renderCallback: FrameRequestCallback | undefined
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      renderCallback = callback
      return 1
    })
    const bridge = createBrowserLeaferCanvasBridge() as unknown as {
      document: EditorDocument | undefined
      objectsByLayerId: Map<string, Record<string, unknown>>
      editor: { update: ReturnType<typeof vi.fn> }
      leafer: { forceRender: ReturnType<typeof vi.fn> }
      applyPatches(document: EditorDocument, patches: readonly DocumentPatch[]): Promise<boolean>
    }
    const document = createEmptyDocument({ id: 'stroke-appearance', name: 'Stroke', width: 320, height: 240 })
    document.rootLayerIds = ['shape-a']
    document.layers['shape-a'] = {
      id: 'shape-a', type: 'shape', shape: 'rectangle', name: 'Shape', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over',
      size: { width: 100, height: 80 },
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
      fill: { kind: 'solid', color: '#ffffff' },
      stroke: { kind: 'solid', color: '#000000' },
      strokeWidth: 1,
    }
    const object: Record<string, unknown> = {}
    bridge.document = document
    bridge.objectsByLayerId.set('shape-a', object)
    bridge.editor = { update: vi.fn() }
    bridge.leafer = { forceRender: vi.fn() }
    const patches: DocumentPatch[] = [
      { op: 'replace', path: ['layers', 'shape-a', 'stroke'], value: { kind: 'solid', color: '#ff0000' } },
      { op: 'replace', path: ['layers', 'shape-a', 'strokeWidth'], value: 4 },
    ]

    await bridge.applyPatches(applyDocumentPatches(document, patches), patches)
    renderCallback?.(0)

    expect(object.strokeWidth).toBe(4)
    expect(bridge.editor.update).not.toHaveBeenCalled()
    expect(bridge.leafer.forceRender).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('keeps shape appearance and dimensions edits on the incremental projection path', () => {
    const bridge = createBrowserLeaferCanvasBridge() as unknown as {
      objectsByLayerId: Map<string, object>
      canApplyPatchIncrementally(document: ReturnType<typeof createEmptyDocument>, patch: DocumentPatch): boolean
    }
    const document = createEmptyDocument({ id: 'stroke-width', name: 'Stroke width', width: 320, height: 240 })
    document.rootLayerIds = ['shape-a']
    document.layers['shape-a'] = {
      id: 'shape-a', type: 'shape', shape: 'rectangle', name: 'Shape', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over',
      size: { width: 100, height: 80 },
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
      fill: { kind: 'solid', color: '#ffffff' }, strokeWidth: 1,
    }
    bridge.objectsByLayerId.set('shape-a', {})

    for (const patch of [
      { op: 'replace', path: ['layers', 'shape-a', 'strokeWidth'], value: 4 },
      { op: 'replace', path: ['layers', 'shape-a', 'fill'], value: { kind: 'solid', color: '#f00' } },
      { op: 'replace', path: ['layers', 'shape-a', 'size'], value: { width: 120, height: 90 } },
      { op: 'add', path: ['layers', 'shape-a', 'stroke'], value: { kind: 'solid', color: '#000' } },
    ] as const) {
      expect(bridge.canApplyPatchIncrementally(document, patch)).toBe(true)
    }
  })

  it('forwards temporary mask previews without changing the document', async () => {
    const bridge = new FakeLeaferCanvasBridge()
    const engine = new LeaferEngine({ createBridge: () => bridge })

    engine.setLayerMaskPreviewSource('layer-a', 'blob:preview-mask')
    engine.setLayerMaskPreviewSource('layer-a', null)

    expect([...bridge.maskPreviewSources.entries()]).toEqual([['layer-a', null]])
  })

  it('forwards the resize mode to the bridge and re-emits the change once', () => {
    const bridge = new FakeLeaferCanvasBridge()
    const engine = new LeaferEngine({ createBridge: () => bridge })
    const listener = vi.fn()
    engine.subscribe('resizeModeChanged', listener)

    engine.setResizeMode('scale')
    engine.setResizeMode('scale')

    expect(bridge.resizeMode).toBe('scale')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith({ mode: 'scale' })

    engine.setResizeMode('size')
    expect(bridge.resizeMode).toBe('size')
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('uses the bridge incremental path for a top-level transform patch', async () => {
    const bridge = new FakeLeaferCanvasBridge()
    const engine = new LeaferEngine({ createBridge: () => bridge })
    const document = createEmptyDocument({ id: 'incremental', name: 'Incremental', width: 640, height: 480 })
    document.rootLayerIds = ['layer-a']
    document.layers['layer-a'] = {
      id: 'layer-a', type: 'shape', shape: 'rectangle', name: 'A', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over',
      size: { width: 100, height: 80 },
      transform: {
        x: 10, y: 20, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0,
        flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
      },
      fill: { kind: 'solid', color: '#ffffff' },
    }

    await engine.mount({ appendChild() {}, removeChild() {} } as unknown as HTMLElement)
    await engine.setDocument(document)
    await engine.applyPatches([{
      op: 'replace',
      path: ['layers', 'layer-a', 'transform'],
      value: { ...document.layers['layer-a']!.transform, x: 120 },
    }])

    expect(bridge.incrementalPatches).toHaveLength(1)
    expect(bridge.incrementalPatches[0]?.[0]?.path).toEqual(['layers', 'layer-a', 'transform'])
  })
})
