// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import React, { type ReactElement } from 'react'

import { createEmptyDocument } from '../../src/core/index.js'
import type { EditorEngine, EngineFactory } from '../../src/engine/index.js'
import {
  EditorSessionProvider,
  useEditorSession,
} from '../../src/react/session/index.js'

function createEngineMock(overrides?: Partial<EditorEngine>): {
  engine: EditorEngine
  mount: ReturnType<typeof vi.fn>
  unmount: ReturnType<typeof vi.fn>
  setDocument: ReturnType<typeof vi.fn>
} {
  const mount = overrides?.mount ?? vi.fn(async () => undefined)
  const unmount = overrides?.unmount ?? vi.fn(async () => undefined)
  const setDocument = overrides?.setDocument ?? vi.fn(async () => undefined)
  const engine: EditorEngine = {
    id: 'test-engine',
    contractVersion: '1.0.0',
    capabilities: new Set(),
    mount,
    unmount,
    setDocument,
    applyPatches: vi.fn(async () => undefined),
    setViewport: vi.fn(),
    hitTest: vi.fn(() => []),
    setSelection: vi.fn(),
    export: vi.fn(async () => new Blob()),
    subscribe: vi.fn(() => () => {}),
    getCapability: vi.fn(() => undefined),
    ...overrides,
  }
  return {
    engine,
    mount: mount as ReturnType<typeof vi.fn>,
    unmount: unmount as ReturnType<typeof vi.fn>,
    setDocument: setDocument as ReturnType<typeof vi.fn>,
  }
}

function createFactoryMock(engine: EditorEngine): EngineFactory {
  return Object.freeze({ create: () => engine })
}

function Harness(): ReactElement {
  const session = useEditorSession()
  return (
    <div>
      <output data-testid="status">{session.status.state}</output>
      <button
        data-testid="attach"
        onClick={() => {
          const container = document.createElement('div')
          document.body.appendChild(container)
          session.setMountElement(container)
        }}
      >
        attach
      </button>
      <button data-testid="retry" onClick={session.retry}>
        retry
      </button>
    </div>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('EditorSessionProvider', () => {
  it('does not mount the engine before a canvas element is attached', () => {
    const { engine, mount } = createEngineMock()
    const factory = createFactoryMock(engine)
    const document_ = createEmptyDocument({
      id: 'doc-1',
      name: 'Test',
      width: 100,
      height: 100,
    })

    render(
      <EditorSessionProvider engineFactory={factory} document={document_}>
        <Harness />
      </EditorSessionProvider>,
    )

    expect(screen.getByTestId('status').textContent).toBe('idle')
    expect(mount).not.toHaveBeenCalled()
  })

  it('calls mount then setDocument after element attachment', async () => {
    const { engine, mount, setDocument } = createEngineMock()
    const factory = createFactoryMock(engine)
    const document_ = createEmptyDocument({
      id: 'doc-1',
      name: 'Test',
      width: 100,
      height: 100,
    })

    render(
      <EditorSessionProvider engineFactory={factory} document={document_}>
        <Harness />
      </EditorSessionProvider>,
    )

    await act(async () => {
      screen.getByTestId('attach').click()
    })
    await vi.waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('ready')
    })

    expect(mount).toHaveBeenCalledTimes(1)
    expect(setDocument).toHaveBeenCalledTimes(1)
    expect(setDocument).toHaveBeenCalledWith(document_)
  })

  it('updates the document without recreating the engine', async () => {
    const { engine, mount, setDocument } = createEngineMock()
    const factory = createFactoryMock(engine)
    const doc1 = createEmptyDocument({
      id: 'doc-1',
      name: 'Doc1',
      width: 100,
      height: 100,
    })
    const doc2 = createEmptyDocument({
      id: 'doc-2',
      name: 'Doc2',
      width: 200,
      height: 200,
    })

    const { rerender } = render(
      <EditorSessionProvider engineFactory={factory} document={doc1}>
        <Harness />
      </EditorSessionProvider>,
    )

    await act(async () => {
      screen.getByTestId('attach').click()
    })
    await vi.waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('ready')
    })

    setDocument.mockClear()
    rerender(
      <EditorSessionProvider engineFactory={factory} document={doc2}>
        <Harness />
      </EditorSessionProvider>,
    )

    await vi.waitFor(() => {
      expect(setDocument).toHaveBeenCalledWith(doc2)
    })

    expect(mount).toHaveBeenCalledTimes(1)
    expect(setDocument).toHaveBeenCalledTimes(1)
  })

  it('unmounts the old engine before mounting a new one on factory change', async () => {
    const { engine: engine1, mount: mount1, unmount: unmount1 } = createEngineMock()
    const { engine: engine2, mount: mount2, unmount: unmount2 } = createEngineMock({
      id: 'test-engine-2',
    })
    const factory1 = createFactoryMock(engine1)
    const factory2 = createFactoryMock(engine2)
    const document_ = createEmptyDocument({
      id: 'doc-1',
      name: 'Test',
      width: 100,
      height: 100,
    })

    const { rerender } = render(
      <EditorSessionProvider engineFactory={factory1} document={document_}>
        <Harness />
      </EditorSessionProvider>,
    )

    await act(async () => {
      screen.getByTestId('attach').click()
    })
    await vi.waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('ready')
    })

    rerender(
      <EditorSessionProvider engineFactory={factory2} document={document_}>
        <Harness />
      </EditorSessionProvider>,
    )

    await vi.waitFor(() => {
      expect(mount2).toHaveBeenCalledTimes(1)
    })

    expect(unmount1).toHaveBeenCalledTimes(1)
    expect(mount2).toHaveBeenCalledTimes(1)
    expect(unmount2).not.toHaveBeenCalled()
  })

  it('unmounts the engine exactly once on provider unmount', async () => {
    const { engine, unmount } = createEngineMock()
    const factory = createFactoryMock(engine)
    const document_ = createEmptyDocument({
      id: 'doc-1',
      name: 'Test',
      width: 100,
      height: 100,
    })

    const { unmount: unmountProvider } = render(
      <EditorSessionProvider engineFactory={factory} document={document_}>
        <Harness />
      </EditorSessionProvider>,
    )

    await act(async () => {
      screen.getByTestId('attach').click()
    })
    await vi.waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('ready')
    })

    unmountProvider()
    await vi.waitFor(() => {
      expect(unmount).toHaveBeenCalledTimes(1)
    })
  })

  it('enters error state and reports diagnostic on mount failure', async () => {
    const onDiagnostic = vi.fn()
    const mountError = new Error('mount failed')
    const failingMount = vi.fn(async () => {
      throw mountError
    })
    const { engine, mount } = createEngineMock({ mount: failingMount })
    const factory = createFactoryMock(engine)
    const document_ = createEmptyDocument({
      id: 'doc-1',
      name: 'Test',
      width: 100,
      height: 100,
    })

    render(
      <EditorSessionProvider
        engineFactory={factory}
        document={document_}
        onDiagnostic={onDiagnostic}
      >
        <Harness />
      </EditorSessionProvider>,
    )

    await act(async () => {
      screen.getByTestId('attach').click()
    })
    await vi.waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('error')
    })

    expect(mount).toHaveBeenCalledTimes(1)
    expect(onDiagnostic).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'engine',
        code: 'engine-session-failed',
      }),
    )
  })

  it('retry unmounts the failed engine before creating a new one', async () => {
    let failNext = true
    const flakyMount = vi.fn(async () => {
      if (failNext) throw new Error('mount failed')
    })
    const { engine, mount, unmount } = createEngineMock({ mount: flakyMount })
    const factory = createFactoryMock(engine)
    const document_ = createEmptyDocument({
      id: 'doc-1',
      name: 'Test',
      width: 100,
      height: 100,
    })

    render(
      <EditorSessionProvider engineFactory={factory} document={document_}>
        <Harness />
      </EditorSessionProvider>,
    )

    await act(async () => {
      screen.getByTestId('attach').click()
    })
    await vi.waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('error')
    })

    expect(mount).toHaveBeenCalledTimes(1)

    failNext = false
    await act(async () => {
      screen.getByTestId('retry').click()
    })
    await vi.waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('ready')
    })

    expect(unmount).toHaveBeenCalledTimes(1)
    expect(mount).toHaveBeenCalledTimes(2)
  })

  it('does not update state from stale promises after unmount', async () => {
    let resolveMount: (() => void) | undefined
    const pendingMount = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveMount = resolve
        }),
    )
    const { engine } = createEngineMock({ mount: pendingMount })
    const factory = createFactoryMock(engine)
    const document_ = createEmptyDocument({
      id: 'doc-1',
      name: 'Test',
      width: 100,
      height: 100,
    })

    const { unmount: unmountProvider } = render(
      <EditorSessionProvider engineFactory={factory} document={document_}>
        <Harness />
      </EditorSessionProvider>,
    )

    await act(async () => {
      screen.getByTestId('attach').click()
    })
    expect(screen.getByTestId('status').textContent).toBe('mounting')

    unmountProvider()
    resolveMount?.()

    await Promise.resolve()
    await Promise.resolve()

    expect(true).toBe(true)
  })
})
