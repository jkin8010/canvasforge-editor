// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ToolRail } from '../../src/react/workspace/tool-rail.js'
import type { ToolPresentationDefinition } from '../../src/react/plugins/types.js'

vi.mock('../../src/i18n/index.js', () => ({
  useI18n: () => ({ t: (key: string) => key, language: 'zh-CN', setLanguage: () => undefined }),
}))

function icon(): () => React.ReactElement {
  return () => <svg aria-hidden="true" />
}

function tool(toolId: string, groupId?: string): ToolPresentationDefinition {
  return { toolId, label: toolId, icon: icon() as never, ...(groupId ? { groupId } : {}) }
}

const TOOLS = [
  tool('move'),
  tool('rect', 'shape'),
  tool('ellipse', 'shape'),
  tool('pen'),
]

function renderRail(activeToolId: string | null = null) {
  const onSelectTool = vi.fn()
  const view = render(<ToolRail tools={TOOLS} activeToolId={activeToolId} onSelectTool={onSelectTool} />)
  return { view, onSelectTool }
}

describe('ToolRail grouping', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('collapses a group into one button plus a toggle', () => {
    const { view } = renderRail()
    expect(view.container.querySelector('[data-tool-id="rect"]')).toBeTruthy()
    // 组内第二个成员不出现在工具条上，只在弹层里
    expect(view.container.querySelectorAll('[data-tool-id="ellipse"]')).toHaveLength(0)
    expect(view.container.querySelector('[data-canvasforge-tool-group-toggle="group:shape"]')).toBeTruthy()
  })

  it('keeps ungrouped tools as plain buttons without a toggle', () => {
    const { view } = renderRail()
    const move = view.container.querySelector('[data-tool-id="move"]')
    expect(move).toBeTruthy()
    expect(move?.closest('.canvasforge-tool-group')).toBeNull()
  })

  it('opens the popover and lists every member', () => {
    const { view } = renderRail()
    fireEvent.click(view.container.querySelector('[data-canvasforge-tool-group-toggle="group:shape"]') as Element)
    const popover = view.container.querySelector('[data-canvasforge-tool-group-popover="group:shape"]')
    expect(popover).toBeTruthy()
    const ids = Array.from(popover?.querySelectorAll('[data-tool-id]') ?? []).map((node) =>
      node.getAttribute('data-tool-id'),
    )
    expect(ids).toEqual(['rect', 'ellipse'])
  })

  it('selects a member from the popover and closes it', () => {
    const { view, onSelectTool } = renderRail()
    fireEvent.click(view.container.querySelector('[data-canvasforge-tool-group-toggle="group:shape"]') as Element)
    fireEvent.click(view.container.querySelector('[data-canvasforge-tool-group-popover="group:shape"] [data-tool-id="ellipse"]') as Element)

    expect(onSelectTool).toHaveBeenCalledWith('ellipse')
    expect(view.container.querySelector('[data-canvasforge-tool-group-popover="group:shape"]')).toBeNull()
  })

  it('remembers the last chosen member as the group face', () => {
    const { view } = renderRail()
    fireEvent.click(view.container.querySelector('[data-canvasforge-tool-group-toggle="group:shape"]') as Element)
    fireEvent.click(view.container.querySelector('[data-canvasforge-tool-group-popover="group:shape"] [data-tool-id="ellipse"]') as Element)

    // 工具条上的主按钮现在代表 ellipse
    const face = view.container.querySelector('.canvasforge-tool-group [data-tool-id]')
    expect(face?.getAttribute('data-tool-id')).toBe('ellipse')
  })

  it('shows the active member as the group face', () => {
    const { view } = renderRail('ellipse')
    const face = view.container.querySelector('.canvasforge-tool-group [data-tool-id]')
    expect(face?.getAttribute('data-tool-id')).toBe('ellipse')
    expect(face?.getAttribute('data-active')).toBe('true')
  })

  it('closes the popover on Escape', () => {
    const { view } = renderRail()
    fireEvent.click(view.container.querySelector('[data-canvasforge-tool-group-toggle="group:shape"]') as Element)
    expect(view.container.querySelector('[data-canvasforge-tool-group-popover="group:shape"]')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(view.container.querySelector('[data-canvasforge-tool-group-popover="group:shape"]')).toBeNull()
  })
})
