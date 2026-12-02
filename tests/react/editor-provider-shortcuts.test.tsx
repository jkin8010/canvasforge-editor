// @vitest-environment jsdom
// 0.4.0-alpha：快捷键分发收进 EditorProvider，键位全部来自 ActionDescriptor。
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'

import { createEmptyDocument } from '../../src/core/index.js'
import type { EditorEngine, EngineFactory } from '../../src/engine/index.js'
import { EditorProvider } from '../../src/react/editor/editor-provider.js'
import { EditorSessionProvider } from '../../src/react/session/editor-session-provider.js'
import { activateEditorKeyboardScope } from '../../src/react/editor/editor-keyboard-scope.js'
import { createActionRegistry } from '../../src/react/actions/registry.js'
import type { ActionDescriptor } from '../../src/react/actions/types.js'
import { withI18n } from '../helpers/render-with-i18n.js'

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
  } as unknown as EditorEngine
}

const engineFactory: EngineFactory = Object.freeze({ create: createFakeEngine })

function action(id: string, extra: Partial<ActionDescriptor>): ActionDescriptor {
  return { id, labelKey: 'editor.action.' + id, group: 'edit', run: () => {}, ...extra }
}

function mount(actions: readonly ActionDescriptor[]): void {
  const document = createEmptyDocument({ id: 'shortcut-doc', name: 'Shortcuts', width: 8, height: 8 })
  const factory = engineFactory
  render(
    withI18n(
      React.createElement(
        EditorSessionProvider,
        {
          engineFactory: factory,
          document,
          children: React.createElement(
            EditorProvider,
            {
              engineFactory: factory,
              document,
              keyboardScopeId: 'kb-shortcuts',
              actionRegistry: createActionRegistry(actions),
              children: React.createElement('div', null, 'body'),
            },
          ),
        },
      ),
    ),
  )
  activateEditorKeyboardScope('kb-shortcuts')
}

function press(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  window.dispatchEvent(event)
  return event
}

afterEach(() => {
  /* 卸载会自己退订作用域，这里只需清 DOM 与 stub。 */
  cleanup()
})

/* jsdom 的 UA 不是 mac：mod 落在 Ctrl 上（快捷键描述里的 mod 早就是这么判的）。 */

describe('EditorProvider shortcut dispatch', () => {
  it('runs the injected registry instead of the process-wide default', async () => {
    vi.stubGlobal('innerWidth', 1440)
    vi.stubGlobal('innerHeight', 900)
    const run = vi.fn(async () => {})
    mount([action('host.export', { shortcut: { key: 'j', mod: true }, run })])

    await vi.waitFor(() => expect(document.body.textContent).toContain('body'))
    const event = press({ key: 'j', ctrlKey: true })

    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1))
    expect(event.defaultPrevented).toBe(true)
  })

  it('keeps a disabled selection key away from the browser default', async () => {
    vi.stubGlobal('innerWidth', 1440)
    vi.stubGlobal('innerHeight', 900)
    const run = vi.fn()
    mount([
      action('select.all', {
        group: 'select',
        shortcut: { key: 'a', mod: true },
        isEnabled: () => false,
        run,
      }),
    ])

    await vi.waitFor(() => expect(document.body.textContent).toContain('body'))
    // ⌘A 交还给浏览器就是"整页文字被高亮"：禁用也要拦下，但不执行。
    const event = press({ key: 'a', ctrlKey: true })
    expect(event.defaultPrevented).toBe(true)
    expect(run).not.toHaveBeenCalled()
  })

  it('ignores auto-repeat and events someone already handled', async () => {
    vi.stubGlobal('innerWidth', 1440)
    vi.stubGlobal('innerHeight', 900)
    const run = vi.fn(async () => {})
    mount([action('host.export', { shortcut: { key: 'j', mod: true }, run })])

    await vi.waitFor(() => expect(document.body.textContent).toContain('body'))
    /* 长按：撤销一次按一次，不连撤。 */
    press({ key: 'j', ctrlKey: true, repeat: true })
    /* 更靠前的捕获监听已经 preventDefault 过：不再执行第二遍。 */
    const claimed = new KeyboardEvent('keydown', { key: 'j', ctrlKey: true, bubbles: true, cancelable: true })
    claimed.preventDefault()
    window.dispatchEvent(claimed)

    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(run).not.toHaveBeenCalled()
  })
})
