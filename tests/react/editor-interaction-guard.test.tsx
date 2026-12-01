// @vitest-environment jsdom
// FIX-P2-1：`interactionStarted` 守卫（只有真正的指针手势才开交互事务）的单测。
//
// 背景：引擎也会在**没有指针手势**时发 `interactionStarted`（实测：方向键让 Leafer 发 `editor.move`
// → bridge `startNativeInteraction`），而这类交互永远等不到 `interactionCommitted`，会在
// CommandManager 里留下一个没人收尾的事务（0 补丁、不进 History、画面不变，但会吞掉之后手势的补丁）。
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'

import { createEmptyDocument, type EditorDocument } from '../../src/core/index.js'
import type { EditorEngine, EngineFactory } from '../../src/engine/index.js'
import type { DocumentPatch } from '../../src/engine/types.js'
import { EditorWorkspace } from '../../src/react/workspace/editor-workspace.js'
import { useEditor, type EditorContextValue } from '../../src/react/editor/editor-context.js'
import type { PanelProps, ReactEditorPlugin } from '../../src/react/plugins/types.js'

const LAYER_ID = 'guarded-layer'

const testDocument = {
  ...createEmptyDocument({ id: 'guard-doc', name: 'Guard Doc', width: 800, height: 600, background: '#ffffff' }),
  rootLayerIds: [LAYER_ID],
  layers: {
    [LAYER_ID]: {
      id: LAYER_ID, type: 'shape', shape: 'rectangle', name: 'Rectangle', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over',
      size: { width: 200, height: 120 },
      transform: { x: 100, y: 100, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
      fill: { kind: 'solid', color: '#e0523d' },
    },
  },
} as unknown as EditorDocument

const MOVE_PATCH: DocumentPatch = { op: 'replace', path: ['layers', LAYER_ID, 'opacity'], value: 0.5 }

interface ControllableEngine extends EditorEngine {
  emit(event: 'interactionStarted', payload: { mode: 'move' | 'resize' | 'rotate' | 'skew'; layerIds: readonly string[] }): void
  emit(event: 'interactionCommitted', payload: { patches: readonly DocumentPatch[]; label?: string }): void
  emit(event: string, payload: unknown): void
}

function createControllableEngine(): ControllableEngine {
  const listeners = new Map<string, Set<(payload: never) => void>>()
  const engine = {
    id: 'controllable-engine',
    contractVersion: '1.0.0',
    capabilities: new Set<string>(),
    mount: vi.fn(async () => undefined),
    unmount: vi.fn(async () => undefined),
    setDocument: vi.fn(async () => undefined),
    applyPatches: vi.fn(async () => undefined),
    setViewport: vi.fn(),
    hitTest: vi.fn(() => []),
    setSelection: vi.fn(),
    export: vi.fn(async () => new Blob()),
    getCapability: vi.fn(() => undefined),
    subscribe: vi.fn((event: string, handler: (payload: never) => void) => {
      const set = listeners.get(event) ?? new Set()
      set.add(handler)
      listeners.set(event, set)
      return () => { set.delete(handler) }
    }),
    emit: (event: string, payload: unknown) => {
      for (const handler of [...(listeners.get(event) ?? [])]) (handler as (value: unknown) => void)(payload)
    },
  }
  return engine as unknown as ControllableEngine
}

const fakeFactory = (engine: EditorEngine): EngineFactory => Object.freeze({ create: () => engine })

let editorRef: EditorContextValue | null = null

function ProbePanel(_: PanelProps): React.ReactNode {
  editorRef = useEditor()
  return React.createElement('div', { 'data-testid': 'probe' })
}

const probePlugin: ReactEditorPlugin = {
  id: 'probe.plugin',
  version: '1.0.0',
  setup(context) {
    return context.registerPanel({
      id: 'probe.panel',
      title: 'Probe',
      component: ProbePanel,
      defaultDock: 'right-top',
    })
  },
}

const layoutStorage = {
  load: () => ({
    version: 1 as const,
    rightDockWidth: 320,
    rightDockCollapsed: false,
    rightDockSplit: 0.44,
    upperPanelId: 'probe.panel',
    lowerPanelId: 'probe.panel',
  }),
  save: () => {},
}

async function renderWorkspace(engine: ControllableEngine): Promise<void> {
  vi.stubGlobal('innerWidth', 1440)
  vi.stubGlobal('innerHeight', 900)
  render(
    React.createElement(EditorWorkspace, {
      engineFactory: fakeFactory(engine),
      document: testDocument,
      plugins: [probePlugin],
      layoutStorage,
      locale: 'en-US',
    }),
  )
  await waitFor(() => expect(editorRef).not.toBeNull())
  // 订阅只在会话就绪（provider 拿到 engine）之后建立。
  await waitFor(() => expect(editorRef!.engine).not.toBeNull())
}

function pointerDown(): void {
  act(() => { window.dispatchEvent(new Event('pointerdown', { bubbles: true })) })
}

function pointerUp(): void {
  act(() => { window.dispatchEvent(new Event('pointerup', { bubbles: true })) })
}

afterEach(() => {
  cleanup()
  editorRef = null
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('interactionStarted guard', () => {
  it('does not open an interaction transaction without a pointer gesture', async () => {
    const engine = createControllableEngine()
    await renderWorkspace(engine)

    act(() => { engine.emit('interactionStarted', { mode: 'move', layerIds: [LAYER_ID] }) })

    expect(editorRef!.hasOpenInteraction()).toBe(false)

    // 非指针来源的补丁仍然落地：走 `interactionCommitted` 的原子 execute 路径。
    act(() => { engine.emit('interactionCommitted', { patches: [MOVE_PATCH], label: 'Move layer' }) })
    await waitFor(() => expect(engine.applyPatches).toHaveBeenCalledTimes(1))
    expect(editorRef!.hasOpenInteraction()).toBe(false)
    await waitFor(() => expect(editorRef!.history.entries).toHaveLength(1))
    expect(editorRef!.history.entries[0]!.label).toBe('Move layer')
  })

  it('opens and commits the interaction transaction during a pointer gesture', async () => {
    const engine = createControllableEngine()
    await renderWorkspace(engine)

    pointerDown()
    act(() => { engine.emit('interactionStarted', { mode: 'move', layerIds: [LAYER_ID] }) })
    expect(editorRef!.hasOpenInteraction()).toBe(true)

    act(() => { engine.emit('interactionCommitted', { patches: [MOVE_PATCH], label: 'Move layer' }) })
    await waitFor(() => expect(editorRef!.hasOpenInteraction()).toBe(false))
    await waitFor(() => expect(editorRef!.history.entries).toHaveLength(1))
    expect(engine.applyPatches).toHaveBeenCalledTimes(1)

    // 松手之后，同一个非指针来源的 interactionStarted 不再开事务（也不会留下幻影）。
    pointerUp()
    act(() => { engine.emit('interactionStarted', { mode: 'move', layerIds: [LAYER_ID] }) })
    expect(editorRef!.hasOpenInteraction()).toBe(false)
  })
})
