// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'

import { DockArea } from '../../src/react/workspace/dock-area.js'
import { withI18n } from '../helpers/render-with-i18n.js'
import { useWorkspaceLayout } from '../../src/react/layout/use-workspace-layout.js'
import type { LayoutStorage, WorkspaceLayout } from '../../src/react/layout/types.js'
import type { PanelDefinition } from '../../src/react/plugins/types.js'

function panel(id: string, throwOnRender = false): PanelDefinition {
  return {
    id,
    title: `Panel: ${id}`,
    component: () => {
      if (throwOnRender) throw new Error('panel error')
      return React.createElement('div', { 'data-testid': `panel-${id}` }, `Content: ${id}`)
    },
    defaultDock: id.includes('lower') ? 'right-bottom' : 'right-top',
  }
}

function makeLayout(overrides?: Partial<WorkspaceLayout>): WorkspaceLayout {
  return {
    version: 1,
    rightDockWidth: 320,
    rightDockCollapsed: false,
    rightDockSplit: 0.44,
    upperPanelId: 'properties',
    lowerPanelId: 'layers',
    ...overrides,
  }
}

function DockHarness({
  panels,
  storedLayout,
}: {
  panels: PanelDefinition[]
  storedLayout?: WorkspaceLayout
}): React.ReactNode {
  const storageRef = React.useRef<LayoutStorage>({
    load: () => storedLayout ?? null,
    save: vi.fn(),
  })
  const onDiagnosticRef = React.useRef(vi.fn())
  const layout = useWorkspaceLayout(storageRef.current, onDiagnosticRef.current)
  return React.createElement(DockArea, { panels, layout, onDiagnostic: onDiagnosticRef.current })
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('DockArea', () => {
  it('renders upper and lower panels', async () => {
    const panels = [panel('properties'), panel('layers')]
    render(withI18n(React.createElement(DockHarness, { panels, storedLayout: makeLayout() })))
    await vi.waitFor(() => {
      expect(screen.getByTestId('panel-properties')).toBeDefined()
    })
    expect(screen.getByTestId('panel-layers')).toBeDefined()
  })

  it('renders width and split separators with accessible labels', async () => {
    const panels = [panel('properties'), panel('layers')]
    render(withI18n(React.createElement(DockHarness, { panels, storedLayout: makeLayout() })))
    await vi.waitFor(() => {
      expect(screen.getByTestId('panel-properties')).toBeDefined()
    })
    expect(screen.getByRole('separator', { name: 'Resize right dock' })).toBeDefined()
    // 上下分区已改为可滚动面板列表，不再有区域分隔条。
    expect(screen.queryByRole('separator', { name: 'Resize dock regions' })).toBeNull()
  })

  it('shows error state for a throwing panel without removing other panels', async () => {
    const panels = [panel('crasher', true), panel('layers')]
    render(withI18n(React.createElement(DockHarness, {
      panels,
      storedLayout: makeLayout({ upperPanelId: 'crasher' }),
    })))
    await vi.waitFor(() => {
      expect(screen.getByText('Panel error')).toBeDefined()
    })
    expect(screen.getByTestId('panel-layers')).toBeDefined()
  })

  it('collapses and restores the dock', async () => {
    const panels = [panel('properties'), panel('layers')]
    render(withI18n(React.createElement(DockHarness, { panels, storedLayout: makeLayout() })))
    await vi.waitFor(() => {
      expect(screen.getByTestId('panel-properties')).toBeDefined()
    })

    await fireEvent.click(screen.getByRole('button', { name: 'Collapse dock' }))

    await vi.waitFor(() => {
      expect(screen.queryByText('Panel: properties')).toBeNull()
    })
    expect(screen.getByRole('button', { name: 'Expand dock' })).toBeDefined()

    // 收起只藏面板列，图标列要留着，且没有任何图标算"显示中"。
    // 同时顶部必须留有展开入口——否则图标列成了一堆点不动的死图标。
    expect(screen.getByRole('button', { name: 'Expand dock' })).toBeDefined()
    const rail = document.querySelector('[data-canvasforge-region="dock-rail"]')
    expect(rail).not.toBeNull()
    expect(rail?.getAttribute('data-canvasforge-dock-collapsed')).toBe('true')
    const icons = [...document.querySelectorAll('[data-canvasforge-dock-rail-item]')]
    expect(icons).toHaveLength(2)
    expect(icons.every((e) => e.getAttribute('data-canvasforge-dock-rail-active') === 'false')).toBe(true)

    await fireEvent.click(screen.getByRole('button', { name: 'Expand dock' }))
    await vi.waitFor(() => {
      expect(screen.getByTestId('panel-properties')).toBeDefined()
    })

    // 面板切换走左侧图标列：`layers` 已在显示，点一下应收起它。
    const rails = [...document.querySelectorAll('[data-canvasforge-dock-rail-item]')].map((e) =>
      e.getAttribute('data-canvasforge-dock-rail-item'))
    expect(rails).toContain('layers')
    expect(screen.getAllByTestId('panel-layers')).toHaveLength(1)

    await fireEvent.click(document.querySelector('[data-canvasforge-dock-rail-item="layers"]') as Element)
    await vi.waitFor(() => {
      expect(screen.queryByTestId('panel-layers')).toBeNull()
    })

    // 再点一次恢复。
    await fireEvent.click(document.querySelector('[data-canvasforge-dock-rail-item="layers"]') as Element)
    await vi.waitFor(() => {
      expect(screen.getByTestId('panel-layers')).toBeDefined()
    })
  })

  it('expands and keeps a panel when its icon is clicked while collapsed', async () => {
    const panels = [panel('properties'), panel('layers')]
    render(withI18n(React.createElement(DockHarness, { panels, storedLayout: makeLayout() })))
    await vi.waitFor(() => {
      expect(screen.getByTestId('panel-layers')).toBeDefined()
    })

    await fireEvent.click(screen.getByRole('button', { name: 'Collapse dock' }))
    await vi.waitFor(() => {
      expect(document.querySelector('[data-canvasforge-dock-collapsed="true"]')).not.toBeNull()
    })

    // 收起时点图标的意图是"我要看它"，不是"切换开闭"：
    // 该面板本来就在列表里，展开后应仍然可见。
    await fireEvent.click(document.querySelector('[data-canvasforge-dock-rail-item="layers"]') as Element)

    await vi.waitFor(() => {
      expect(document.querySelector('[data-canvasforge-dock-collapsed="false"]')).not.toBeNull()
    })
    expect(screen.getByTestId('panel-layers')).toBeDefined()
    expect(screen.getByTestId('panel-properties')).toBeDefined()
  })
})
