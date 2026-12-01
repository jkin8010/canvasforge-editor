// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'

import { createEmptyDocument, type EditorDocument } from '../../src/core/index.js'
import type { EditorEngine, EngineFactory } from '../../src/engine/index.js'
import type { AssetResult, ImageProcessor, ProcessorCapability } from '../../src/processor/index.js'
import { EditorWorkspace } from '../../src/react/workspace/editor-workspace.js'
import { EditorProvider } from '../../src/react/editor/editor-provider.js'
import { withI18n } from '../helpers/render-with-i18n.js'
// 期望值从 i18n bundle 取（规范 §5：测试不抄文案）；locale 在渲染处显式固定为 en-US。
import { enUS } from '../../src/i18n/bundles/en-US.js'
import { EditorSessionProvider } from '../../src/react/session/editor-session-provider.js'
import type { EditorContextValue } from '../../src/react/editor/editor-context.js'

function createFakeEngine(): EditorEngine & { applyPatches: ReturnType<typeof vi.fn> } {
  return {
    id: 'fake-engine',
    contractVersion: '1.0.0',
    capabilities: new Set(),
    mount: vi.fn(async () => undefined),
    unmount: vi.fn(async () => undefined),
    setDocument: vi.fn(async () => undefined),
    applyPatches: vi.fn(async () => undefined),
    setViewport: vi.fn(),
    hitTest: vi.fn(() => []),
    setSelection: vi.fn(),
    export: vi.fn(async () => new Blob()),
    subscribe: vi.fn(() => () => {}),
    getCapability: vi.fn(() => undefined),
  } as unknown as EditorEngine & { applyPatches: ReturnType<typeof vi.fn> }
}

function createFakeFactory(engine: EditorEngine): EngineFactory {
  return Object.freeze({ create: () => engine })
}

interface ScopeRecords {
  readonly forScope: string[]
  readonly cancelScope: Array<{ scopeId: string; reason?: string }>
  readonly cancelPending: string[]
}

/** 记录型 ImageProcessor：所有作业作用域相关调用都被留下来，供断言检查。 */
function createRecordingProcessor(): { processor: ImageProcessor; records: ScopeRecords } {
  const records: ScopeRecords = { forScope: [], cancelScope: [], cancelPending: [] }
  const asset = (assetId: string): AssetResult => ({
    assetId, blob: new Blob([]), width: 1, height: 1, mimeType: 'image/png',
  })
  const base = {
    version: 'recording-processor',
    capabilities: new Set<ProcessorCapability>(),
    initialize: vi.fn(async () => undefined),
    rasterize: vi.fn(async () => asset('rasterize')),
    applyFilter: vi.fn(async () => asset('filter')),
    previewChannel: vi.fn(async () => asset('channel')),
    combineMasks: vi.fn(async () => asset('mask-combine')),
    applyMask: vi.fn(async () => asset('mask')),
    refineMask: vi.fn(async () => asset('mask-refine')),
    materializeSelectionMask: vi.fn(async () => asset('selection-mask')),
    combineSelection: vi.fn(async () => asset('selection-combine')),
    refineSelection: vi.fn(async () => asset('selection-refine')),
    liquify: vi.fn(async () => asset('liquify')),
    brush: vi.fn(async () => asset('brush')),
    removeBackground: vi.fn(async () => asset('remove-background')),
    solidKey: vi.fn(async () => asset('solid-key')),
    decontaminateColor: vi.fn(async () => asset('decontaminate-color')),
    guidedMatting: vi.fn(async () => asset('guided-matting')),
    export: vi.fn(async () => new Blob()),
    dispose: vi.fn(async () => undefined),
    cancelScope: vi.fn((scopeId: string, reason?: string) => { records.cancelScope.push({ scopeId, reason }) }),
    cancelPending: vi.fn((reason?: string) => { records.cancelPending.push(reason ?? '') }),
  }
  const view = (scopeId?: string): ImageProcessor => ({
    ...base,
    jobScopeId: scopeId,
    forScope: (next: string) => { records.forScope.push(next); return view(next) },
  })
  return { processor: view(), records }
}

const shapeLayerId = 'shape-1'
const documentWithShape = {
  ...createEmptyDocument({ id: 'scope-doc', name: 'Scope Doc', width: 1280, height: 720, background: '#ffffff' }),
  rootLayerIds: [shapeLayerId],
  layers: {
    [shapeLayerId]: {
      id: shapeLayerId, type: 'shape', name: 'Rectangle', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 200, height: 120 },
      transform: { x: 100, y: 100, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
      shape: 'rectangle', fill: { kind: 'solid', color: '#e0523d' },
    },
  },
} as unknown as EditorDocument

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function stubWindow(): void {
  vi.stubGlobal('innerWidth', 1440)
  vi.stubGlobal('innerHeight', 900)
}

describe('EditorProvider job scope', () => {
  it('exposes a scope-tagged processor without cancelling on ordinary edits', async () => {
    stubWindow()
    const engine = createFakeEngine()
    const { processor, records } = createRecordingProcessor()
    render(
      React.createElement(EditorWorkspace, {
        engineFactory: createFakeFactory(engine),
        document: documentWithShape,
        locale: 'en-US',
        initialSelection: [shapeLayerId],
        processor,
      }),
    )

    await vi.waitFor(() => expect(screen.getByLabelText(enUS.tool.canvasforge.builtin['shape-tools'].rectangle)).toBeDefined())
    await vi.waitFor(() => expect(document.querySelector('.canvasforge-layer-item[data-selected="true"]')).not.toBeNull())

    // provider 必须为调用方请求一个带 scope 的视图
    await vi.waitFor(() => expect(records.forScope.length).toBeGreaterThan(0))
    const scopeId = records.forScope.at(-1)!
    expect(scopeId.length).toBeGreaterThan(0)
    records.cancelScope.length = 0
    records.cancelPending.length = 0

    // 一次普通编辑（删除图层）会产生补丁并让 document prop 换对象
    await act(async () => { screen.getByText('Rectangle', { selector: '.canvasforge-layer-name' }).click() })
    await act(async () => {
      screen.getByText('Rectangle', { selector: '.canvasforge-layer-name' })
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    })
    await vi.waitFor(() => expect(screen.queryByText('Rectangle', { selector: '.canvasforge-layer-name' })).toBeNull())

    // 关键：普通补丁落地不得再取消在途作业（旧实现按 document 对象身份判断，每次编辑都会全局取消）
    expect(records.cancelScope).toEqual([])
    expect(records.cancelPending).toEqual([])
  })

  it('cancels only its own scope when the session unmounts', async () => {
    stubWindow()
    const engine = createFakeEngine()
    const { processor, records } = createRecordingProcessor()
    render(
      React.createElement(EditorWorkspace, {
        engineFactory: createFakeFactory(engine),
        document: documentWithShape,
        locale: 'en-US',
        processor,
      }),
    )
    await vi.waitFor(() => expect(records.forScope.length).toBeGreaterThan(0))
    const scopeId = records.forScope.at(-1)!
    records.cancelScope.length = 0
    records.cancelPending.length = 0

    cleanup()

    expect(records.cancelScope).toEqual([{ scopeId, reason: 'Editor session ended' }])
    // 绝不退化为全局清理 —— 那会连带中止其它会话（例如 Mask Editor）的作业
    expect(records.cancelPending).toEqual([])
  })

  it('cancels its own scope when the document instance is replaced in place', async () => {
    stubWindow()
    const engine = createFakeEngine()
    const { processor, records } = createRecordingProcessor()
    const factory = createFakeFactory(engine)
    const renderProvider = (document: EditorDocument) => React.createElement(
      EditorSessionProvider,
      {
        engineFactory: factory,
        document,
        children: React.createElement(
          EditorProvider,
          {
            engineFactory: factory,
            document,
            keyboardScopeId: 'kb-1',
            jobScopeId: 'job-1',
            processor,
            children: React.createElement('div', null, 'body'),
          },
        ),
      },
    )

    const view = render(withI18n(renderProvider(documentWithShape)))
    await vi.waitFor(() => expect(records.forScope.length).toBeGreaterThan(0))
    records.cancelScope.length = 0
    records.cancelPending.length = 0

    // 同一 provider 实例内替换文档实例（id 变化）
    const replacement = { ...documentWithShape, id: 'scope-doc-2' } as EditorDocument
    view.rerender(withI18n(renderProvider(replacement)))

    await vi.waitFor(() => {
      expect(records.cancelScope).toEqual([{ scopeId: 'job-1', reason: 'Document changed' }])
    })
    expect(records.cancelPending).toEqual([])
  })

  it('rejects document writes from a late callback after the session unmounts', async () => {
    stubWindow()
    const engine = createFakeEngine()
    const { processor } = createRecordingProcessor()
    // 只保留非 null 的那一份：卸载时 provider 会以 null 回调一次用于清理。
    let applyPatches: EditorContextValue['applyPatches'] | null = null
    render(
      React.createElement(EditorWorkspace, {
        engineFactory: createFakeFactory(engine),
        document: documentWithShape,
        locale: 'en-US',
        processor,
        onApplyPatchesReady: (fn) => { if (fn) applyPatches = fn },
      }),
    )
    await vi.waitFor(() => expect(applyPatches).not.toBeNull())
    const lateApplyPatches = applyPatches!
    const rename = (name: string) => [
      { op: 'replace' as const, path: ['layers', shapeLayerId, 'name'], value: name },
    ]

    // 先证明会话已就绪（`onApplyPatchesReady` 只表示回调可用，不代表引擎/CommandManager 已建好）：
    // 卸载前的写入必须真正到达引擎，否则下面的拒绝断言会因为"根本没写"而假通过。
    await vi.waitFor(async () => {
      await lateApplyPatches(rename('primed'), 'prime')
      expect(engine.applyPatches).toHaveBeenCalledTimes(1)
    })

    cleanup()
    engine.applyPatches.mockClear()

    // 模拟"卸载后才返回的异步回调"：旧 provider 闭包里的 applyPatches 必须拒绝写入
    await expect(lateApplyPatches(rename('late'), 'late write')).rejects.toMatchObject({ name: 'AbortError' })
    expect(engine.applyPatches).not.toHaveBeenCalled()
  })
})
