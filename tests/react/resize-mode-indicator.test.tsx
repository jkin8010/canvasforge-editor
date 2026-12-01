// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'

import { createEmptyDocument } from '../../src/core/index.js'
import { DEFAULT_RESIZE_MODE, type EditorEngine, type EngineEventMap, type EngineFactory } from '../../src/engine/index.js'
import { EDITOR_CONTRACT_VERSION } from '../../src/version.js'
import { EditorWorkspace } from '../../src/react/workspace/editor-workspace.js'
import { isActiveEditorKeyboardScope } from '../../src/react/editor/editor-keyboard-scope.js'

const testDocument = createEmptyDocument({
  id: 'resize-mode-doc',
  name: 'Resize mode',
  width: 1280,
  height: 720,
  background: '#ffffff',
})

type FakeEngine = EditorEngine & {
  setResizeMode: ReturnType<typeof vi.fn>
}

/** Fake engine that mirrors the real contract: `setResizeMode` emits to subscribers. */
function createFakeEngine(id: string): FakeEngine {
  const listeners = new Map<keyof EngineEventMap, Set<(payload: never) => void>>()
  const engine: FakeEngine = {
    id,
    contractVersion: EDITOR_CONTRACT_VERSION,
    capabilities: new Set(),
    mount: vi.fn(async () => undefined),
    unmount: vi.fn(async () => undefined),
    setDocument: vi.fn(async () => undefined),
    applyPatches: vi.fn(async () => undefined),
    setViewport: vi.fn(),
    hitTest: vi.fn(() => []),
    setSelection: vi.fn(),
    export: vi.fn(async () => new Blob()),
    subscribe: vi.fn((event, listener) => {
      const bucket = listeners.get(event) ?? new Set()
      bucket.add(listener as (payload: never) => void)
      listeners.set(event, bucket)
      return () => bucket.delete(listener as (payload: never) => void)
    }) as EditorEngine['subscribe'],
    getCapability: vi.fn(() => undefined),
    setResizeMode: vi.fn((mode: 'size' | 'scale') => {
      for (const listener of listeners.get('resizeModeChanged') ?? []) {
        listener({ mode } as never)
      }
    }),
  }
  return engine
}

function createFakeFactory(engine: EditorEngine): EngineFactory {
  return Object.freeze({ create: () => engine })
}

function toast(): Element | null {
  return document.querySelector('[data-canvasforge-region="resize-mode-toast"]')
}

function statusMode(scopeIndex = 0): Element | null {
  return document.querySelectorAll('[data-canvasforge-region="status-resize-mode"]')[scopeIndex] ?? null
}

function workspaceRoots(): Element[] {
  return [...document.querySelectorAll('[data-canvasforge-workspace-scope]')]
}

function pressShiftZ(target: Element | Window = window): void {
  fireEvent.keyDown(target, { key: 'Z', shiftKey: true })
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function renderWorkspace(engine: EditorEngine): Promise<void> {
  vi.stubGlobal('innerWidth', 1440)
  vi.stubGlobal('innerHeight', 900)
  render(
    React.createElement(EditorWorkspace, {
      engineFactory: createFakeFactory(engine),
      document: testDocument,
      // 本文件断言的是既有中文文案 ⇒ 显式把 locale 固定为 zh-CN（不依赖运行机器的 navigator）。
      locale: 'zh-CN',
    }),
  )
  await vi.waitFor(() => {
    expect(document.querySelector('[data-canvasforge-region="status-bar"]')).not.toBeNull()
  })
  // The provider only drives the engine once the session reports it as ready;
  // its subscriptions are the observable signal for that.
  await vi.waitFor(() => {
    expect(engine.subscribe).toHaveBeenCalled()
  })
}

describe('resize mode indicator', () => {
  it('shows the mode toast and the status bar segment after a mode change', async () => {
    const engine = createFakeEngine('engine-main')
    await renderWorkspace(engine)

    // Mounting is silent: the default mode is only visible in the status bar.
    expect(toast()).toBeNull()
    expect(statusMode()?.textContent).toContain('调整尺寸：宽高')
    expect(statusMode()?.getAttribute('data-resize-mode')).toBe(DEFAULT_RESIZE_MODE)

    pressShiftZ()
    expect(engine.setResizeMode).toHaveBeenCalledWith('scale')
    await vi.waitFor(() => {
      expect(toast()?.textContent).toContain('调整尺寸方式：缩放')
    })
    expect(toast()?.getAttribute('data-resize-mode')).toBe('scale')
    expect(toast()?.getAttribute('role')).toBe('status')
    expect(toast()?.getAttribute('aria-live')).toBe('polite')
    expect(statusMode()?.textContent).toContain('调整尺寸：缩放')
    expect(statusMode()?.getAttribute('data-resize-mode')).toBe('scale')

    // Shift+Z again returns to size mode in both places.
    pressShiftZ()
    expect(engine.setResizeMode).toHaveBeenLastCalledWith('size')
    await vi.waitFor(() => {
      expect(toast()?.textContent).toContain('调整尺寸方式：宽高')
    })
    expect(statusMode()?.textContent).toContain('调整尺寸：宽高')
    expect(statusMode()?.getAttribute('data-resize-mode')).toBe('size')
  })

  it('auto-dismisses the toast without changing the status bar', async () => {
    vi.useFakeTimers()
    const engine = createFakeEngine('engine-main')
    await renderWorkspace(engine)

    act(() => {
      pressShiftZ()
    })
    expect(toast()).not.toBeNull()

    act(() => {
      vi.advanceTimersByTime(2400)
    })
    expect(toast()).toBeNull()
    expect(statusMode()?.textContent).toContain('调整尺寸：缩放')
  })

  it('ignores Ctrl/Cmd+Shift+Z, plain Z and keystrokes inside editable fields', async () => {
    const engine = createFakeEngine('engine-main')
    await renderWorkspace(engine)
    const input = document.createElement('input')
    document.body.appendChild(input)

    fireEvent.keyDown(window, { key: 'Z', shiftKey: true, ctrlKey: true })
    fireEvent.keyDown(window, { key: 'Z', shiftKey: true, metaKey: true })
    fireEvent.keyDown(window, { key: 'z' })
    fireEvent.keyDown(input, { key: 'Z', shiftKey: true })
    expect(engine.setResizeMode).not.toHaveBeenCalled()

    input.remove()
  })

  it('toggles only the active keyboard scope, so a nested mask editor cannot change the main workspace', async () => {
    const mainEngine = createFakeEngine('engine-main')
    const maskEngine = createFakeEngine('engine-mask')
    await renderWorkspace(mainEngine)
    // Opening the mask editor renders a second workspace (with its own engine)
    // inside a keyboard-scope boundary; it registers last, so it is active.
    const boundary = document.createElement('div')
    boundary.setAttribute('data-canvasforge-keyboard-scope-boundary', '')
    document.body.appendChild(boundary)
    const nested = document.createElement('div')
    boundary.appendChild(nested)
    render(
      React.createElement(EditorWorkspace, {
        engineFactory: createFakeFactory(maskEngine),
        document: testDocument,
      }),
      { container: nested },
    )
    await vi.waitFor(() => {
      expect(workspaceRoots()).toHaveLength(2)
      expect(maskEngine.subscribe).toHaveBeenCalled()
    })
    // The nested workspace registered last, so it owns the keyboard scope.
    expect(isActiveEditorKeyboardScope(workspaceRoots()[1]!.getAttribute('data-canvasforge-workspace-scope')!)).toBe(true)

    pressShiftZ()
    expect(maskEngine.setResizeMode).toHaveBeenCalledWith('scale')
    expect(mainEngine.setResizeMode).not.toHaveBeenCalled()
    // Only the mask editor workspace reflects the change.
    expect(statusMode(0)?.getAttribute('data-resize-mode')).toBe(DEFAULT_RESIZE_MODE)
    expect(statusMode(1)?.getAttribute('data-resize-mode')).toBe('scale')

    // Bringing the main workspace back to the foreground flips the ownership.
    act(() => {
      fireEvent.pointerDown(workspaceRoots()[0]!)
    })
    pressShiftZ()
    expect(mainEngine.setResizeMode).toHaveBeenCalledWith('scale')
    expect(maskEngine.setResizeMode).toHaveBeenCalledTimes(1)
    expect(statusMode(0)?.getAttribute('data-resize-mode')).toBe('scale')
    expect(statusMode(1)?.getAttribute('data-resize-mode')).toBe('scale')
  })
})
