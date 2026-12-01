// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const editorMock = vi.hoisted(() => ({
  beginInteraction: vi.fn(() => 'interaction-1'),
  appendInteractionPatches: vi.fn(async () => undefined),
  applyPatches: vi.fn(async () => undefined),
  commitInteraction: vi.fn(async () => undefined),
}))

vi.mock('../../src/react/editor/editor-context.js', () => ({
  useEditor: () => editorMock,
}))

import { useContinuousPatches } from '../../src/react/editor/use-continuous-patches.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  editorMock.beginInteraction.mockClear()
  editorMock.appendInteractionPatches.mockClear()
  editorMock.applyPatches.mockClear()
  editorMock.commitInteraction.mockClear()
})

describe('useContinuousPatches', () => {
  it('batches high-frequency values outside the control and flushes the latest on commit', () => {
    let frameCallback: FrameRequestCallback | undefined
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frameCallback = callback
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const { result, unmount } = renderHook(() => useContinuousPatches())
    const first = { op: 'replace' as const, path: ['layers', 'layer-a', 'fill'] as const, value: { color: '#00000080' } }
    const latest = { ...first, value: { color: '#00000040' } }

    act(() => {
      result.current.apply([first], 'Set alpha')
      result.current.apply([latest], 'Set alpha')
    })

    expect(editorMock.appendInteractionPatches).not.toHaveBeenCalled()
    act(() => frameCallback?.(16))
    expect(editorMock.appendInteractionPatches).toHaveBeenCalledOnce()
    expect(editorMock.appendInteractionPatches).toHaveBeenCalledWith([latest])

    act(() => result.current.commit())
    expect(editorMock.commitInteraction).toHaveBeenCalledOnce()
    unmount()
  })
})
