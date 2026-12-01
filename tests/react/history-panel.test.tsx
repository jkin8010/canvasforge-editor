// @vitest-environment jsdom
// History Panel：完整时间线渲染 + 跳转。
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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

function renderPanel(
  entries: readonly HistoryEntrySummary[],
  currentIndex: number,
  jumpToHistory: (index: number) => Promise<void>,
) {
  const value = {
    history: { canUndo: currentIndex >= 0, canRedo: currentIndex < entries.length - 1, entries, currentIndex },
    jumpToHistory,
  } as unknown as EditorContextValue
  const Panel = historyPanelDefinition.component as ComponentType<PanelProps>
  return render(createElement(EditorContext.Provider, { value }, createElement(Panel)))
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

  it('点击任意一行用它的下标跳转，点当前行不发请求', () => {
    const jumpToHistory = vi.fn(async () => {})
    const { container } = renderPanel([entry('a', '移动图层'), entry('b', '调整大小')], 1, jumpToHistory)

    fireEvent.click(screen.getByText('移动图层'))
    expect(jumpToHistory).toHaveBeenCalledWith(0)

    fireEvent.click(screen.getByText('panel.canvasforge.builtin.history.initial'))
    expect(jumpToHistory).toHaveBeenCalledWith(-1)

    const active = container.querySelector('[data-canvasforge-history-index="1"]')!
    fireEvent.click(active)
    expect(jumpToHistory).toHaveBeenCalledTimes(2)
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
