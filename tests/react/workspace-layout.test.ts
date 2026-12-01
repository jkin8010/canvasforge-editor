import { describe, expect, it } from 'vitest'

import {
  createDefaultWorkspaceLayout,
  normalizeWorkspaceLayout,
} from '../../src/react/layout/index.js'

describe('createDefaultWorkspaceLayout', () => {
  it('returns the exact default layout', () => {
    expect(createDefaultWorkspaceLayout()).toEqual({
      version: 1,
      rightDockWidth: 300,
      rightDockCollapsed: false,
      rightDockSplit: 0.44,
      upperPanelId: 'canvasforge.builtin.properties',
      lowerPanelId: 'canvasforge.builtin.layers',
      // 面板列默认「图层在上、属性在下」：先选图层，再看属性。
      panelIds: ['canvasforge.builtin.layers', 'canvasforge.builtin.properties'],
      hiddenPanelIds: [],
      collapsedPanelIds: [],
    })
  })
})

describe('normalizeWorkspaceLayout', () => {
  it('clamps dock width to the 240-520 range', () => {
    expect(normalizeWorkspaceLayout({
      version: 1,
      rightDockWidth: 999,
      rightDockCollapsed: false,
      rightDockSplit: 0.5,
      upperPanelId: null,
      lowerPanelId: null,
    })).toMatchObject({ rightDockWidth: 520 })

    expect(normalizeWorkspaceLayout({
      version: 1,
      rightDockWidth: 10,
      rightDockCollapsed: false,
      rightDockSplit: 0.5,
      upperPanelId: null,
      lowerPanelId: null,
    })).toMatchObject({ rightDockWidth: 240 })
  })

  it('clamps dock split to the 0.2-0.8 range', () => {
    expect(normalizeWorkspaceLayout({
      version: 1,
      rightDockWidth: 300,
      rightDockCollapsed: false,
      rightDockSplit: -1,
      upperPanelId: null,
      lowerPanelId: null,
    })).toMatchObject({ rightDockSplit: 0.2 })

    expect(normalizeWorkspaceLayout({
      version: 1,
      rightDockWidth: 300,
      rightDockCollapsed: false,
      rightDockSplit: 5,
      upperPanelId: null,
      lowerPanelId: null,
    })).toMatchObject({ rightDockSplit: 0.8 })
  })

  it('falls back to defaults for unsupported versions', () => {
    expect(normalizeWorkspaceLayout({ version: 2 })).toEqual(
      createDefaultWorkspaceLayout(),
    )
  })

  it('falls back to defaults for non-objects', () => {
    expect(normalizeWorkspaceLayout(null)).toEqual(
      createDefaultWorkspaceLayout(),
    )
    expect(normalizeWorkspaceLayout('not-a-layout')).toEqual(
      createDefaultWorkspaceLayout(),
    )
    expect(normalizeWorkspaceLayout(undefined)).toEqual(
      createDefaultWorkspaceLayout(),
    )
    expect(normalizeWorkspaceLayout([1, 2, 3])).toEqual(
      createDefaultWorkspaceLayout(),
    )
  })

  it('replaces invalid fields with defaults but keeps valid ones', () => {
    const normalized = normalizeWorkspaceLayout({
      version: 1,
      rightDockWidth: 'wide',
      rightDockCollapsed: 'yes',
      rightDockSplit: NaN,
      upperPanelId: 42,
      lowerPanelId: 'layers-custom',
    })

    expect(normalized).toMatchObject({
      version: 1,
      rightDockWidth: 300,
      rightDockCollapsed: false,
      rightDockSplit: 0.44,
      upperPanelId: 'canvasforge.builtin.properties',
      lowerPanelId: 'layers-custom',
    })
  })

  it('preserves valid nullable panel IDs', () => {
    expect(normalizeWorkspaceLayout({
      version: 1,
      rightDockWidth: 300,
      rightDockCollapsed: true,
      rightDockSplit: 0.5,
      upperPanelId: null,
      lowerPanelId: null,
    })).toMatchObject({
      upperPanelId: null,
      lowerPanelId: null,
      rightDockCollapsed: true,
    })
  })
})
