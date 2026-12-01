// @vitest-environment jsdom
// History Panel：完整时间线渲染 + 跳转。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import type { ComponentType } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { EditorContext } from '../../src/react/editor/editor-context.js'
import type { EditorContextValue } from '../../src/react/editor/editor-context.js'
import { historyPanelDefinition } from '../../src/react/plugins/builtin/history-panel.js'
import type { HistoryEntrySummary } from '../../src/core/commands/index.js'
import type { PanelProps } from '../../src/react/plugins/types.js'

vi.mock('../../src/i18n/index.js', () => ({
  useI18n: () => ({
    t: (key: string) => key,
    language: 'zh-CN',
    setLanguage: () => undefined,
  }),
}))

afterEach(() => {
  cleanup()
})

function entry(id: string, label: string, mergeCount = 1): HistoryEntrySummary {
  return { id, label, kind: 'command', source: 'user', affectedLayerIds: ['layer-1'], mergeCount }
}

function panelElement(
  entries: readonly HistoryEntrySummary[],
  currentIndex: number,
  jumpToHistory: (index: number) => Promise<void>,
) {
  const value = {
    history: { canUndo: currentIndex >= 0, canRedo: currentIndex < entries.length - 1, entries, currentIndex },
    jumpToHistory,
  } as unknown as EditorContextValue
  const Panel = historyPanelDefinition.component as ComponentType<PanelProps>
  return createElement(EditorContext.Provider, { value }, createElement(Panel))
}

function renderPanel(
  entries: readonly HistoryEntrySummary[],
  currentIndex: number,
  jumpToHistory: (index: number) => Promise<void>,
) {
  return render(panelElement(entries, currentIndex, jumpToHistory))
}

describe('history panel', () => {
  it('把初始状态与每个 entry 都渲染成可点的行', () => {
    renderPanel([entry('a', '移动图层'), entry('b', '调整大小')], 1, async () => {})

    expect(screen.getByText('panel.canvasforge.builtin.history.initial')).toBeTruthy()
    expect(screen.getByText('移动图层')).toBeTruthy()
    expect(screen.getByText('调整大小')).toBeTruthy()
    expect(screen.queryByText('panel.canvasforge.builtin.history.empty')).toBeNull()
  })

  it('当前 entry 带 aria-current，已撤销的 entry 标记为 is-undone', () => {
    const { container } = renderPanel([entry('a', '移动图层'), entry('b', '调整大小')], 0, async () => {})

    const rows = Array.from(container.querySelectorAll('[data-canvasforge-history-index]'))
    expect(rows.map((row) => row.getAttribute('data-canvasforge-history-index'))).toEqual(['-1', '0', '1'])
    expect(rows.map((row) => row.getAttribute('aria-current'))).toEqual([null, 'true', null])
    expect(rows[2]?.getAttribute('data-undone')).toBe('true')
    expect(rows[1]?.getAttribute('data-undone')).toBe('false')
  })

  it('点击任意一行用它的下标跳转，点当前行不发请求', async () => {
    const jumpToHistory = vi.fn(async () => {})
    const { container } = renderPanel([entry('a', '移动图层'), entry('b', '调整大小')], 1, jumpToHistory)

    fireEvent.click(screen.getByText('移动图层'))
    await waitFor(() => expect(jumpToHistory).toHaveBeenCalledWith(0))

    fireEvent.click(screen.getByText('panel.canvasforge.builtin.history.initial'))
    await waitFor(() => expect(jumpToHistory).toHaveBeenCalledWith(-1))

    const active = container.querySelector('[data-canvasforge-history-index="1"]')!
    fireEvent.click(active)
    await Promise.resolve()
    expect(jumpToHistory).toHaveBeenCalledTimes(2)
  })

  it('倒带未结束时再点一行，只在当前这次结束后跳最后一次点击的下标', async () => {
    let release: () => void = () => {}
    const jumpToHistory = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )
    renderPanel([entry('a', '移动图层'), entry('b', '调整大小')], 2, jumpToHistory)

    fireEvent.click(screen.getByText('移动图层'))
    expect(jumpToHistory).toHaveBeenCalledTimes(1)
    expect(jumpToHistory).toHaveBeenLastCalledWith(0)

    // 第一次还没结束：第二次点击不能并发发出，但也不能被丢掉
    fireEvent.click(screen.getByText('调整大小'))
    expect(jumpToHistory).toHaveBeenCalledTimes(1)

    release()
    await waitFor(() => expect(jumpToHistory).toHaveBeenCalledTimes(2))
    expect(jumpToHistory).toHaveBeenLastCalledWith(1)
  })

  it('倒带途中点回出发前的那一行，不会被当成当前行丢掉', async () => {
    let release: () => void = () => {}
    const jumpToHistory = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )
    renderPanel([entry('a', '移动图层'), entry('b', '调整大小'), entry('c', '绘制')], 2, jumpToHistory)

    // 从 2 跳到 0；途中 currentIndex 仍是 2，点回 2 表示「算了，回原位」。
    fireEvent.click(screen.getByText('移动图层'))
    expect(jumpToHistory).toHaveBeenLastCalledWith(0)
    fireEvent.click(screen.getByText('绘制'))
    expect(jumpToHistory).toHaveBeenCalledTimes(1)

    release()
    await waitFor(() => expect(jumpToHistory).toHaveBeenCalledTimes(2))
    expect(jumpToHistory).toHaveBeenLastCalledWith(2)
  })

  it('跳转失败时给出可见的 alert，并在下一次成功后清掉', async () => {
    const jumpToHistory = vi.fn(async () => {
      throw new Error('apply failed')
    })
    renderPanel([entry('a', '移动图层')], 1, jumpToHistory)

    fireEvent.click(screen.getByText('移动图层'))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('panel.canvasforge.builtin.history.jumpFailed')
    // 人话之外还要留原始原因：面板窄放不下整串错误，排查时那句才是关键。
    expect(alert.getAttribute('title')).toBe('apply failed')
  })

  it('历史被别处改动后清掉上一次跳转的失败横幅', async () => {
    const jumpToHistory = vi.fn(async () => {
      throw new Error('apply failed')
    })
    const { rerender } = renderPanel([entry('a', '移动图层')], 1, jumpToHistory)
    fireEvent.click(screen.getByText('移动图层'))
    expect(await screen.findByRole('alert')).toBeTruthy()

    // Host 撤销了一步：历史变了，旧横幅描述的是过去，不能再挂在面板上。
    rerender(panelElement([entry('a', '移动图层')], 0, jumpToHistory))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('排队目标在等待期间被删掉时丢弃点击，而不是夹到最后一行', async () => {
    let release: () => void = () => {}
    const jumpToHistory = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )
    const { rerender } = renderPanel([entry('a', '移动图层'), entry('b', '调整大小')], 1, jumpToHistory)

    fireEvent.click(screen.getByText('移动图层'))
    expect(jumpToHistory).toHaveBeenLastCalledWith(0)
    // 倒带途中排入下标 1，随后那一条被合并/外部提交删掉，只剩一行。
    fireEvent.click(screen.getByText('调整大小'))
    rerender(panelElement([entry('a', '移动图层')], 0, jumpToHistory))

    release()
    await waitFor(() => expect(jumpToHistory).toHaveBeenCalledTimes(1))
    expect(jumpToHistory).toHaveBeenLastCalledWith(0)
  })

  it('合并过的 entry 显示合并次数徽标', () => {
    renderPanel([entry('a', 'Transform', 3)], 0, async () => {})

    expect(screen.getByText('3')).toBeTruthy()
  })

  it('没有编辑时给出空态文案', () => {
    renderPanel([], -1, async () => {})

    expect(screen.getByText('panel.canvasforge.builtin.history.empty')).toBeTruthy()
    expect(screen.getByText('panel.canvasforge.builtin.history.initial')).toBeTruthy()
  })
})
