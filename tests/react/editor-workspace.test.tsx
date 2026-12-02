// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'

import { createEmptyDocument, type EditorDocument } from '../../src/core/index.js'
import type { EditorEngine, EngineFactory } from '../../src/engine/index.js'
import { EditorWorkspace } from '../../src/react/workspace/editor-workspace.js'
import type { ReactEditorPlugin } from '../../src/react/plugins/types.js'
// 期望值从 i18n bundle 取（规范 §5：测试不抄文案）；locale 在每处渲染显式固定为 en-US。
import { enUS } from '../../src/i18n/bundles/en-US.js'
import { zhCN } from '../../src/i18n/bundles/zh-CN.js'

function createFakeEngine(): EditorEngine {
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
  }
}

function createFakeFactory(engine: EditorEngine): EngineFactory {
  return Object.freeze({ create: () => engine })
}

const testDocument = createEmptyDocument({
  id: 'ws-doc',
  name: 'Untitled-1',
  width: 1280,
  height: 720,
  background: '#ffffff',
})

function region(name: string): Element | null {
  return document.querySelector(`[data-canvasforge-region="${name}"]`)
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('EditorWorkspace structure', () => {
  it('renders all six workspace regions', async () => {
    vi.stubGlobal('innerWidth', 1440)
    vi.stubGlobal('innerHeight', 900)
    const engine = createFakeEngine()
    render(
      React.createElement(EditorWorkspace, {
        engineFactory: createFakeFactory(engine),
        document: testDocument,
        locale: 'en-US',
      }),
    )

    await vi.waitFor(() => {
      expect(region('canvas-viewport')).not.toBeNull()
    })

    for (const r of [
      'context-options',
      'tool-rail',
      'document-tabs',
      'canvas-viewport',
      'right-dock',
      'status-bar',
    ]) {
      expect(region(r)).not.toBeNull()
    }
  })

  it('renders the application menu by default, without a File menu', async () => {
    vi.stubGlobal('innerWidth', 1440)
    vi.stubGlobal('innerHeight', 900)
    const engine = createFakeEngine()
    render(
      React.createElement(EditorWorkspace, {
        engineFactory: createFakeFactory(engine),
        document: testDocument,
        locale: 'en-US',
      }),
    )

    await vi.waitFor(() => {
      expect(region('menu-bar')).not.toBeNull()
    })
    expect(screen.queryByText(enUS.editor.menu.edit)).not.toBeNull()
    // 文档生命周期（新建/打开/保存）属于 Host，编辑器不提供 File 菜单。
    expect(screen.queryByText('File')).toBeNull()
  })

  it('hides the application menu when the host opts out', async () => {
    vi.stubGlobal('innerWidth', 1440)
    vi.stubGlobal('innerHeight', 900)
    const engine = createFakeEngine()
    render(
      React.createElement(EditorWorkspace, {
        engineFactory: createFakeFactory(engine),
        document: testDocument,
        locale: 'en-US',
        showMenuBar: false,
      }),
    )

    await vi.waitFor(() => {
      expect(region('canvas-viewport')).not.toBeNull()
    })
    expect(region('menu-bar')).toBeNull()
  })

  it('uses document.metadata.name in the tab', async () => {
    vi.stubGlobal('innerWidth', 1440)
    vi.stubGlobal('innerHeight', 900)
    const engine = createFakeEngine()
    render(
      React.createElement(EditorWorkspace, {
        engineFactory: createFakeFactory(engine),
        document: testDocument,
        locale: 'en-US',
      }),
    )
    expect(document.querySelector('.canvasforge-document-tab')?.textContent).toBe('Untitled-1')
  })

  it('renders placeholder Properties and Layers panels', async () => {
    vi.stubGlobal('innerWidth', 1440)
    vi.stubGlobal('innerHeight', 900)
    const engine = createFakeEngine()
    render(
      React.createElement(EditorWorkspace, {
        engineFactory: createFakeFactory(engine),
        document: testDocument,
        locale: 'en-US',
      }),
    )

    await vi.waitFor(() => {
      expect(document.querySelector('.canvasforge-properties-panel')).toBeDefined()
    })
    expect(document.querySelector('.canvasforge-layers-panel')).toBeDefined()
  })

  it('renders an enabled pointer selection tool in the tool rail', async () => {
    vi.stubGlobal('innerWidth', 1440)
    vi.stubGlobal('innerHeight', 900)
    const engine = createFakeEngine()
    render(
      React.createElement(EditorWorkspace, {
        engineFactory: createFakeFactory(engine),
        document: testDocument,
        locale: 'en-US',
      }),
    )
    const toolBtn = screen.getByLabelText(enUS.editor.tool.pointer)
    expect(toolBtn.getAttribute('disabled')).toBeNull()
  })

  it('shows drawing defaults directly in the toolbar without an extra Add action', async () => {
    vi.stubGlobal('innerWidth', 1440)
    vi.stubGlobal('innerHeight', 900)
    const engine = createFakeEngine()
    render(
      React.createElement(EditorWorkspace, {
        engineFactory: createFakeFactory(engine),
        document: testDocument,
        locale: 'en-US',
      }),
    )

    await vi.waitFor(() => expect(screen.getByLabelText(enUS.tool.canvasforge.builtin['shape-tools'].rectangle)).toBeDefined())
    await act(async () => { screen.getByLabelText(enUS.tool.canvasforge.builtin['shape-tools'].rectangle).click() })
    expect(document.querySelector('[data-canvasforge-tool-options="canvasforge.builtin.rectangle"]')).not.toBeNull()
    expect(screen.getByRole('button', { name: enUS.tool.canvasforge.builtin['shape-tools'].fill })).toBeDefined()
    expect(screen.getByRole('button', { name: enUS.tool.canvasforge.builtin['shape-tools'].stroke })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Add rectangle' })).toBeNull()
  })

  it('resolves the built-in panel and tool copy from the explicitly selected locale', async () => {
    vi.stubGlobal('innerWidth', 1440)
    vi.stubGlobal('innerHeight', 900)
    const engine = createFakeEngine()
    render(
      React.createElement(EditorWorkspace, {
        engineFactory: createFakeFactory(engine),
        document: testDocument,
        locale: 'zh-CN',
      }),
    )

    await vi.waitFor(() => expect(screen.getByLabelText(zhCN.tool.canvasforge.builtin['shape-tools'].rectangle)).toBeDefined())
    expect(document.querySelector('.canvasforge-layers-panel')?.textContent)
      .toContain(zhCN.panel.canvasforge.builtin.layers.empty)
  })

  it('deletes the selected layer with the Delete key and records one undoable edit', async () => {
    vi.stubGlobal('innerWidth', 1440)
    vi.stubGlobal('innerHeight', 900)
    const engine = createFakeEngine()
    const layerId = 'delete-me'
    const documentWithLayer = {
      ...testDocument,
      rootLayerIds: [layerId],
      layers: {
        [layerId]: {
          id: layerId, type: 'shape', name: 'Rectangle', parentId: null, visible: true, locked: false,
          opacity: 1, blendMode: 'source-over', size: { width: 200, height: 120 },
          transform: { x: 100, y: 100, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
          shape: 'rectangle', fill: { kind: 'solid', color: '#e0523d' },
        },
      },
    } as unknown as EditorDocument
    render(
      React.createElement(EditorWorkspace, {
        engineFactory: createFakeFactory(engine),
        document: documentWithLayer,
        locale: 'en-US',
        initialSelection: [layerId],
      }),
    )

    await vi.waitFor(() => expect(screen.getByLabelText(enUS.tool.canvasforge.builtin['shape-tools'].rectangle)).toBeDefined())
    await vi.waitFor(() => expect(document.querySelector('.canvasforge-layer-item[data-selected="true"]')).not.toBeNull())
    await act(async () => { screen.getByText('Rectangle', { selector: '.canvasforge-layer-name' }).click() })
    await act(async () => { screen.getByText('Rectangle', { selector: '.canvasforge-layer-name' }).dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })) })
    await vi.waitFor(() => expect(screen.queryByText('Rectangle', { selector: '.canvasforge-layer-name' })).toBeNull())
    expect(screen.getByRole('button', { name: enUS.editor.action.undo }).getAttribute('disabled')).toBeNull()
  })
})

describe('EditorWorkspace plugin contributions', () => {
  it('renders custom tools from plugins and swaps context options on activation', async () => {
    vi.stubGlobal('innerWidth', 1440)
    vi.stubGlobal('innerHeight', 900)
    const engine = createFakeEngine()
    const plugin: ReactEditorPlugin = {
      id: 'custom.plugin',
      version: '1.0.0',
      setup: (ctx) => {
        ctx.registerToolPresentation({
          toolId: 'custom.transform',
          label: 'Transform',
          icon: () => React.createElement('span', null, 'M'),
          order: 10,
        })
      },
    }

    render(
      React.createElement(EditorWorkspace, {
        engineFactory: createFakeFactory(engine),
        document: testDocument,
        locale: 'en-US',
        plugins: [plugin],
      }),
    )

    await vi.waitFor(() => {
      expect(screen.getByLabelText('Transform')).toBeDefined()
    })

    await act(async () => { screen.getByLabelText('Transform').click() })
    await vi.waitFor(() => { expect(screen.getByText('Transform')).toBeDefined() })
  })

  it('isolates throwing panel errors without removing canvas or other panels', async () => {
    vi.stubGlobal('innerWidth', 1440)
    vi.stubGlobal('innerHeight', 900)
    const engine = createFakeEngine()
    const plugin: ReactEditorPlugin = {
      id: 'crash.plugin',
      version: '1.0.0',
      setup: (ctx) => {
        ctx.registerPanel({
          id: 'crash.panel',
          title: 'Crash',
          component: () => {
            throw new Error('boom')
          },
          defaultDock: 'right-top',
        })
        ctx.registerPanel({
          id: 'good.panel',
          title: 'Good',
          component: () =>
            React.createElement('div', { 'data-testid': 'good-content' }, 'OK'),
          defaultDock: 'right-bottom',
        })
      },
    }

    const onDiagnostic = vi.fn()
    render(
      React.createElement(EditorWorkspace, {
        engineFactory: createFakeFactory(engine),
        document: testDocument,
        locale: 'en-US',
        plugins: [plugin],
        onDiagnostic,
        layoutStorage: {
          load: () => ({
            version: 1 as const,
            rightDockWidth: 320,
            rightDockCollapsed: false,
            rightDockSplit: 0.44,
            upperPanelId: 'crash.panel',
            lowerPanelId: 'good.panel',
          }),
          save: () => {},
        },
      }),
    )

    await vi.waitFor(() => {
      expect(screen.getByText(enUS.editor.app.panelError)).toBeDefined()
    })
    expect(region('canvas-viewport')).not.toBeNull()
    expect(screen.getByTestId('good-content')).toBeDefined()
    expect(onDiagnostic).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'panel',
        code: 'panel-render-failed',
      }),
    )
  })
})

describe('EditorWorkspace minimum size guard', () => {
  it('shows minimum size message below 900x600', () => {
    vi.stubGlobal('innerWidth', 899)
    vi.stubGlobal('innerHeight', 600)
    const engine = createFakeEngine()
    render(
      React.createElement(EditorWorkspace, {
        engineFactory: createFakeFactory(engine),
        document: testDocument,
        locale: 'en-US',
      }),
    )
    expect(region('minimum-size-guard')).not.toBeNull()
    expect(region('canvas-viewport')).toBeNull()
  })

  it('shows the workspace at 900x600', async () => {
    vi.stubGlobal('innerWidth', 900)
    vi.stubGlobal('innerHeight', 600)
    const engine = createFakeEngine()
    render(
      React.createElement(EditorWorkspace, {
        engineFactory: createFakeFactory(engine),
        document: testDocument,
        locale: 'en-US',
      }),
    )
    expect(region('minimum-size-guard')).toBeNull()
  })
})
