// @vitest-environment jsdom
import { act, render, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'

import { MemoryLayoutStorage } from '../../src/react/layout/memory-layout-storage.js'
import { useWorkspaceLayout } from '../../src/react/layout/use-workspace-layout.js'
import type { LayoutStorage, WorkspaceLayout } from '../../src/react/layout/index.js'
import { WORKSPACE_LAYOUT_KEY } from '../../src/react/layout/index.js'

const storedLayout: WorkspaceLayout = {
  version: 1,
  rightDockWidth: 400,
  rightDockCollapsed: true,
  rightDockSplit: 0.6,
  upperPanelId: 'custom-upper',
  lowerPanelId: 'custom-lower',
  // normalize 会给缺省值：旧布局数据没有这些字段时补默认。
  hiddenPanelIds: [],
  panelIds: ['custom-upper', 'custom-lower'],
  collapsedPanelIds: [],
}

function createStorage(initial?: WorkspaceLayout): LayoutStorage & {
  saveCount: number
  lastSaved: WorkspaceLayout | null
} {
  const memory = new MemoryLayoutStorage()
  if (initial) memory.save(WORKSPACE_LAYOUT_KEY, initial)
  let saveCount = 0
  let lastSaved: WorkspaceLayout | null = null
  return {
    load: (key) => memory.load(key),
    save: (key, layout) => {
      saveCount++
      lastSaved = layout
      memory.save(key, layout)
    },
    get saveCount() {
      return saveCount
    },
    get lastSaved() {
      return lastSaved
    },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useWorkspaceLayout', () => {
  it('loads stored layout on mount', async () => {
    const storage = createStorage(storedLayout)
    const { result } = renderHook(() => useWorkspaceLayout(storage))

    expect(result.current.loaded).toBe(false)
    await vi.waitFor(() => {
      expect(result.current.loaded).toBe(true)
    })
    expect(result.current.layout).toEqual(storedLayout)
  })

  it('uses defaults when storage is empty', async () => {
    const storage = createStorage()
    const { result } = renderHook(() => useWorkspaceLayout(storage))

    await vi.waitFor(() => {
      expect(result.current.loaded).toBe(true)
    })
    expect(result.current.layout.rightDockWidth).toBe(300)
    expect(result.current.layout.rightDockSplit).toBe(0.44)
  })

  it('updates temporary drag values without saving', async () => {
    const storage = createStorage()
    const { result } = renderHook(() => useWorkspaceLayout(storage))

    await vi.waitFor(() => {
      expect(result.current.loaded).toBe(true)
    })

    act(() => {
      result.current.setDockWidth(450)
    })
    expect(result.current.layout.rightDockWidth).toBe(450)
    expect(storage.saveCount).toBe(0)

    act(() => {
      result.current.setDockSplit(0.7)
    })
    expect(result.current.layout.rightDockSplit).toBe(0.7)
    expect(storage.saveCount).toBe(0)
  })

  it('saves normalized layout on commit', async () => {
    const storage = createStorage()
    const { result } = renderHook(() => useWorkspaceLayout(storage))

    await vi.waitFor(() => {
      expect(result.current.loaded).toBe(true)
    })

    act(() => {
      result.current.setDockWidth(999)
      result.current.setDockSplit(-1)
    })

    await act(async () => {
      await result.current.commit()
    })

    expect(storage.saveCount).toBe(1)
    expect(storage.lastSaved).toMatchObject({
      rightDockWidth: 520,
      rightDockSplit: 0.2,
    })
    expect(result.current.layout.rightDockWidth).toBe(520)
    expect(result.current.layout.rightDockSplit).toBe(0.2)
  })

  it('saves defaults on reset', async () => {
    const storage = createStorage(storedLayout)
    const { result } = renderHook(() => useWorkspaceLayout(storage))

    await vi.waitFor(() => {
      expect(result.current.loaded).toBe(true)
    })

    await act(async () => {
      await result.current.reset()
    })

    expect(result.current.layout.rightDockWidth).toBe(300)
    expect(result.current.layout.rightDockSplit).toBe(0.44)
    expect(storage.lastSaved?.rightDockWidth).toBe(300)
  })

  it('reports layout-load-failed when load rejects and uses defaults', async () => {
    const onDiagnostic = vi.fn()
    const failingStorage: LayoutStorage = {
      load: () => Promise.reject(new Error('load failed')),
      save: () => {},
    }
    const { result } = renderHook(() =>
      useWorkspaceLayout(failingStorage, onDiagnostic),
    )

    await vi.waitFor(() => {
      expect(result.current.loaded).toBe(true)
    })

    expect(result.current.layout.rightDockWidth).toBe(300)
    expect(onDiagnostic).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'layout',
        code: 'layout-load-failed',
      }),
    )
  })

  it('reports layout-save-failed when save rejects but retains in-memory state', async () => {
    const onDiagnostic = vi.fn()
    const failingStorage: LayoutStorage = {
      load: () => null,
      save: () => Promise.reject(new Error('save failed')),
    }
    const { result } = renderHook(() =>
      useWorkspaceLayout(failingStorage, onDiagnostic),
    )

    await vi.waitFor(() => {
      expect(result.current.loaded).toBe(true)
    })

    act(() => {
      result.current.setDockWidth(400)
    })

    await act(async () => {
      await result.current.commit()
    })

    expect(result.current.layout.rightDockWidth).toBe(400)
    expect(onDiagnostic).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'layout',
        code: 'layout-save-failed',
      }),
    )
  })

  it('ignores stale async load results after unmount', async () => {
    const storedLayout2: WorkspaceLayout = {
      version: 1,
      rightDockWidth: 480,
      rightDockCollapsed: false,
      rightDockSplit: 0.3,
      upperPanelId: null,
      lowerPanelId: null,
    }

    let resolveLoad: ((value: WorkspaceLayout | null) => void) | undefined
    const slowStorage: LayoutStorage = {
      load: () =>
        new Promise((resolve) => {
          resolveLoad = resolve
        }),
      save: () => {},
    }

    const { result, unmount } = renderHook(() =>
      useWorkspaceLayout(slowStorage),
    )

    expect(result.current.loaded).toBe(false)
    unmount()

    resolveLoad?.(storedLayout2)
    await vi.waitFor(() => {
      expect(resolveLoad).toBeDefined()
    })

    // State should remain defaults; no React state update after unmount
    expect(result.current.layout.rightDockWidth).toBe(300)
  })

  it('updates collapsed state and panel selection', async () => {
    const storage = createStorage()
    const { result } = renderHook(() => useWorkspaceLayout(storage))

    await vi.waitFor(() => {
      expect(result.current.loaded).toBe(true)
    })

    act(() => {
      result.current.setDockCollapsed(true)
      result.current.setPanel('upper', 'custom-panel')
      result.current.setPanel('lower', null)
    })

    expect(result.current.layout.rightDockCollapsed).toBe(true)
    expect(result.current.layout.upperPanelId).toBe('custom-panel')
    expect(result.current.layout.lowerPanelId).toBe(null)

    await act(async () => {
      await result.current.commit()
    })

    expect(storage.lastSaved).toMatchObject({
      rightDockCollapsed: true,
      upperPanelId: 'custom-panel',
      lowerPanelId: null,
    })
  })
})

describe('togglePanelVisible', () => {
  it('hides a panel that is currently shown', async () => {
    const storage = createStorage()
    const { result } = renderHook(() => useWorkspaceLayout(storage))
    await vi.waitFor(() => expect(result.current.loaded).toBe(true))

    const shown = result.current.layout.panelIds![0]!
    act(() => result.current.togglePanelVisible(shown))

    expect(result.current.layout.panelIds).not.toContain(shown)
  })

  it('adds a hidden panel back at the end of the list', async () => {
    const storage = createStorage()
    const { result } = renderHook(() => useWorkspaceLayout(storage))
    await vi.waitFor(() => expect(result.current.loaded).toBe(true))

    const shown = result.current.layout.panelIds![0]!
    act(() => result.current.togglePanelVisible(shown))
    act(() => result.current.togglePanelVisible(shown))

    expect(result.current.layout.panelIds).toContain(shown)
  })

  it('keeps the other panels when one is removed', async () => {
    const storage = createStorage()
    const { result } = renderHook(() => useWorkspaceLayout(storage))
    await vi.waitFor(() => expect(result.current.loaded).toBe(true))

    const before = result.current.layout.panelIds!
    act(() => result.current.togglePanelVisible(before[0]!))
    const after = result.current.layout.panelIds!

    // 只移除目标，其余保持原有顺序。
    expect(after).toEqual(before.slice(1))
  })

  it('derives the list from upper/lower when the field is absent', async () => {
    // 旧布局没有 panelIds：直接点图标不能把已在显示的面板挤掉。
    const legacy = { ...storedLayout }
    delete (legacy as { panelIds?: unknown }).panelIds
    const storage = createStorage(legacy)
    const { result } = renderHook(() => useWorkspaceLayout(storage))
    await vi.waitFor(() => expect(result.current.loaded).toBe(true))

    act(() => result.current.togglePanelVisible('custom-lower'))

    expect(result.current.layout.panelIds).toEqual(['custom-upper'])
  })
})
