// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { apngPanelDefinition } from '../../src/react/plugins/builtin/apng-panel.js'

/**
 * APNG 面板的子面板 Tab。
 *
 * 面板原本把「当前帧 / 裁切帧 / 对齐参考帧 / 导出 / 帧详情」纵向平铺，
 * 要找其中一个操作得滚过全部内容。改成 Tab 后同一时刻只展开一块。
 *
 * 这里用 mock 处理器喂一份动画摘要：真实环境需要 Rust/WASM 的 `apng-info`
 * 能力，开发机上不总是可用，而本测试只关心 Tab 的切换与面板可见性。
 */

const LAYER_ID = 'layer-apng'

// 组件只需要 `t` 能把 key 变成稳定文本；这里直接回显 key，断言只看结构与切换。
vi.mock('../../src/i18n/index.js', () => ({
  useI18n: () => ({ t: (key: string) => key, language: 'zh-CN', setLanguage: () => undefined }),
}))

const processorStub = {
  capabilities: new Set(['apng-info']),
  apngInfo: async () => ({
    ok: true,
    animated: true,
    canvas: { width: 80, height: 60 },
    loopCount: 0,
    totalDurationMs: 60,
    frames: [
      { index: 0, rect: '0,0 80x60', delayMs: 20, disposeKey: 'apng.dispose.background', blendKey: 'apng.blend.source', usesDefaultImage: false, dataChunks: 1 },
      { index: 1, rect: '0,0 80x60', delayMs: 40, disposeKey: 'apng.dispose.background', blendKey: 'apng.blend.source', usesDefaultImage: false, dataChunks: 1 },
    ],
  }),
  // 解码失败即可：播放器不渲染，Tab 依旧成立（本测试只验证 Tab）。
  apngFrames: async () => ({ ok: false, error: { code: 'DECODE_FAILED' } }),
}

/*
 * 引用必须稳定：useEditor 每次渲染返回新对象会让 ApngContent 的加载 effect
 * 反复触发，最终把 worker 拖死（表现为 Worker exited unexpectedly）。
 */
const editorStub = {
  document: {
    id: 'doc-1',
    canvas: { width: 80, height: 60 },
    layers: {
      [LAYER_ID]: {
        id: LAYER_ID,
        type: 'image',
        name: 'anim.png',
        assetId: 'asset-apng',
        size: { width: 80, height: 60 },
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, pivot: { x: 0, y: 0 } },
      },
    },
    assets: {
      'asset-apng': {
        id: 'asset-apng',
        mimeType: 'image/png',
        width: 80,
        height: 60,
        // data URL：解析器直接 atob，测试里不需要真实 PNG 字节。
        source: { kind: 'data', data: 'data:image/png;base64,iVBORw0KGgo=' },
      },
    },
  },
  selection: [LAYER_ID],
  processor: processorStub,
  applyPatches: async () => undefined,
  setSelection: () => undefined,
}

vi.mock('../../src/react/editor/editor-context.js', () => ({
  useEditor: () => editorStub,
}))

const Panel = apngPanelDefinition.component as (props: { panelId: string }) => React.ReactNode

afterEach(() => {
  cleanup()
  globalThis.localStorage?.clear()
})

describe('APNG panel tabs', () => {
  it('lists the five sub-panels as tabs and shows only the active one', async () => {
    const { container } = render(<Panel panelId="canvasforge.builtin.apng" />)
    await waitFor(() => expect(container.querySelector('[data-canvasforge-apng-tabs]')).not.toBeNull())

    const tabs = [...container.querySelectorAll('[data-canvasforge-apng-tab]')]
    expect(tabs.map((tab) => tab.getAttribute('data-canvasforge-apng-tab'))).toEqual([
      'frame',
      'trim',
      'align',
      'export',
      'details',
    ])

    // 默认停在「当前帧」，其余子面板的内容不在 DOM 里。
    expect(container.querySelector('[data-canvasforge-apng-tabs] [data-active="true"]')?.getAttribute('data-canvasforge-apng-tab')).toBe('frame')
    expect(container.querySelector('[data-canvasforge-apng-details]')).toBeNull()
    expect(container.querySelector('[data-canvasforge-apng-export]')).toBeNull()
  })

  it('switches panels when a tab is chosen, and remembers the choice', async () => {
    const first = render(<Panel panelId="canvasforge.builtin.apng" />)
    await waitFor(() => expect(first.container.querySelector('[data-canvasforge-apng-tabs]')).not.toBeNull())

    fireEvent.click(first.container.querySelector('[data-canvasforge-apng-tab="details"]')!)
    await waitFor(() => expect(first.container.querySelector('[data-canvasforge-apng-details]')).not.toBeNull())
    expect(globalThis.localStorage?.getItem('canvasforge.editor.apng.tab')).toBe('details')
    first.unmount()

    // 重新挂载后停在最后选择的分类。
    const second = render(<Panel panelId="canvasforge.builtin.apng" />)
    await waitFor(() => expect(second.container.querySelector('[data-canvasforge-apng-tabs]')).not.toBeNull())
    expect(second.container.querySelector('[data-canvasforge-apng-tabs] [data-active="true"]')?.getAttribute('data-canvasforge-apng-tab')).toBe('details')
  })
})
