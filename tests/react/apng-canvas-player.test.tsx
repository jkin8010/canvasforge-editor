// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApngCanvasPlayer } from '../../src/react/workspace/apng-canvas-player.js'

/**
 * 画布 APNG 控制栏。
 *
 * 画面由模块级播放实例驱动（见 apng-playback），组件只负责解码帧、登记实例、
 * 渲染控制栏。这里断言的是接线：控制栏的状态来自实例，操作回到实例。
 *
 * 最重要的回归点是"卸载 ≠ 停止"：取消选中会卸载组件，但动画必须继续。
 */

vi.mock('../../src/i18n/index.js', () => ({
  useI18n: () => ({ t: (key: string) => key, language: 'zh-CN', setLanguage: () => undefined }),
}))

const processorStub = {
  capabilities: new Set(['apng-frames']),
  apngFrames: async () => ({
    ok: true,
    animated: true,
    canvas: { width: 40, height: 30 },
    frames: [0, 1].map((index) => ({
      index,
      durationMs: 100,
      disposeOp: 0,
      disposeOpName: 'APNG_DISPOSE_OP_NONE',
      blendOp: 0,
      blendOpName: 'APNG_BLEND_OP_SOURCE',
      x: 0, y: 0, width: 40, height: 30, pngBase64: btoa('frame'),
    })),
  }),
}

const engineStub = { bindLayerFrameCanvas: () => undefined, refreshLayerFrame: () => undefined }

vi.mock('../../src/react/editor/editor-context.js', () => ({
  useEditor: () => ({ processor: processorStub, engine: engineStub }),
}))

/** 假播放实例：记录调用，状态由测试直接推。 */
function createPlaybackStub() {
  const calls: string[] = []
  let state = { index: 0, frameCount: 2, playing: true, rate: 1, loopCount: Infinity, durationMs: 200 }
  const listeners = new Set<(value: typeof state) => void>()
  const emit = (): void => { for (const listener of [...listeners]) listener(state) }
  return {
    calls,
    get state() { return state },
    async load() { calls.push('load') },
    play() { calls.push('play'); state = { ...state, playing: true }; emit() },
    pause() { calls.push('pause'); state = { ...state, playing: false }; emit() },
    toggle() { state = { ...state, playing: !state.playing }; calls.push('toggle'); emit() },
    seekFrame(index: number) { calls.push(`seek:${index}`); state = { ...state, index }; emit() },
    setRate(rate: number) { calls.push(`rate:${rate}`); state = { ...state, rate }; emit() },
    setLoopCount(count: number) { calls.push(`loop:${count}`) },
    subscribe(listener: (value: typeof state) => void) {
      listeners.add(listener)
      listener(state)
      return () => { listeners.delete(listener) }
    },
    destroy() { calls.push('destroy') },
  }
}

const registry = vi.hoisted(() => ({ current: null as ReturnType<typeof createPlaybackStub> | null }))

vi.mock('../../src/react/apng/apng-playback.js', () => ({
  ApngPlayback: class {
    constructor() { return registry.current as never }
  },
  getApngPlayback: () => registry.current,
  registerApngPlayback: (_layerId: string, playback: unknown) => playback,
}))

const layerId = 'layer-apng'
const documentStub = {
  id: 'doc-1',
  canvas: { width: 100, height: 100 },
  layers: {
    [layerId]: {
      id: layerId, type: 'image', name: 'anim.png', assetId: 'asset-1', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over',
      size: { width: 40, height: 30 },
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, pivot: { x: 0.5, y: 0.5 } },
    },
  },
  assets: {
    'asset-1': {
      id: 'asset-1', kind: 'image', mimeType: 'image/png', width: 40, height: 30,
      source: { kind: 'data', data: 'data:image/png;base64,iVBORw0KGgo=' },
    },
  },
  rootLayerIds: [layerId],
}

const viewport = { zoom: 1, pan: { x: 0, y: 0 } }
const bounds = { left: 10, top: 20, right: 50, bottom: 50 }

function renderPlayer(): ReturnType<typeof render> {
  return render(
    <ApngCanvasPlayer document={documentStub as never} layerId={layerId} viewport={viewport} bounds={bounds} />,
  )
}

afterEach(() => {
  cleanup()
})

describe('ApngCanvasPlayer', () => {
  it('hands the decoded frames to a playback instance and starts it', async () => {
    const stub = createPlaybackStub()
    registry.current = stub
    renderPlayer()
    await waitFor(() => expect(stub.calls).toContain('play'))
    expect(stub.calls).toContain('load')
  })

  it('drives the playback instance from the control bar', async () => {
    const stub = createPlaybackStub()
    registry.current = stub
    const { container } = renderPlayer()
    await waitFor(() => expect(container.querySelector('[data-canvasforge-apng-player-controls]')).not.toBeNull())

    fireEvent.click(container.querySelector('[data-canvasforge-apng-player-action="toggle"]')!)
    expect(stub.calls).toContain('toggle')

    fireEvent.change(container.querySelector('[data-canvasforge-apng-player-seek]')!, { target: { value: '1' } })
    // 拖进度先暂停再跳帧，松手后画面不该自己继续走。
    expect(stub.calls).toContain('pause')
    expect(stub.calls).toContain('seek:1')
  })

  /*
   * 拖动图层时控制栏让开。
   *
   * 按下不算拖动（点一下选中时还要用栏），移动超过阈值才判定；松手恢复。
   */
  it('hides the control bar while the layer is being dragged', async () => {
    const stub = createPlaybackStub()
    registry.current = stub
    // 图层与控制栏要给不同矩形：否则"按在图层上"会被判成"按在栏上"。
    const layerRect = { x: 10, y: 20, left: 10, top: 20, right: 90, bottom: 80, width: 80, height: 60, toJSON: () => ({}) }
    const barRect = { x: 30, y: 70, left: 30, top: 70, right: 88, bottom: 78, width: 58, height: 8, toJSON: () => ({}) }
    const original = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function (this: Element) {
      return (this.classList.contains('canvasforge-apng-player-controls') ? barRect : layerRect) as DOMRect
    }

    const { container } = renderPlayer()
    await waitFor(() => expect(container.querySelector('[data-canvasforge-apng-player-controls]')).not.toBeNull())
    const controls = () => container.querySelector('[data-canvasforge-apng-player-controls]')!

    // 停在图层上：显示
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 40, clientY: 40, bubbles: true }))
    await waitFor(() => expect(controls().getAttribute('data-visible')).toBe('true'))

    // 按下并移动：隐藏
    window.dispatchEvent(new PointerEvent('pointerdown', { clientX: 40, clientY: 40, button: 0, bubbles: true }))
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 60, clientY: 55, bubbles: true }))
    await waitFor(() => expect(controls().getAttribute('data-visible')).toBe('false'))
    expect(controls().getAttribute('data-canvasforge-apng-dragging')).toBe('true')

    // 松手：恢复显示
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    await waitFor(() => expect(controls().getAttribute('data-visible')).toBe('true'), { timeout: 2000 })

    Element.prototype.getBoundingClientRect = original
  })

  /*
   * 回归点：卸载不能停播。
   *
   * 取消选中会卸载本组件；若清理函数里调了 pause/destroy，动画就断在那里 ——
   * 这正是用户报的"未选中时动画停了"。
   */
  it('does not stop playback when unmounted', async () => {
    const stub = createPlaybackStub()
    registry.current = stub
    const view = renderPlayer()
    await waitFor(() => expect(stub.calls).toContain('play'))

    view.unmount()
    expect(stub.calls).not.toContain('pause')
    expect(stub.calls).not.toContain('destroy')
  })
})
