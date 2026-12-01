// @vitest-environment jsdom
// 0.3.0-alpha：Application Menu 的交互与 WAI-ARIA menubar 键盘模型。
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const editor = vi.hoisted(() => {
  const history = { canUndo: true, canRedo: false }
  return {
    history,
    undo: vi.fn(async () => {}),
    redo: vi.fn(async () => {}),
    editTarget: null as unknown,
    selectionCommands: { selectAll: vi.fn(), invertSelection: vi.fn(), deselect: vi.fn() },
    cropFrame: null as unknown,
    applyCrop: vi.fn(async () => {}),
    cancelCrop: vi.fn(),
    warpSession: { status: 'idle' as string },
    beginWarp: vi.fn(),
    applyWarp: vi.fn(async () => {}),
    cancelWarp: vi.fn(),
    textureSession: { status: 'idle' as string },
    openTexturePicker: vi.fn(),
    applyTexture: vi.fn(async () => {}),
    cancelTexture: vi.fn(),
    backgroundPreview: 'document' as string,
    setBackgroundPreview: vi.fn(),
  }
})

vi.mock('../../src/react/editor/editor-context.js', () => ({ useEditor: () => editor }))
vi.mock('../../src/i18n/index.js', () => ({
  useI18n: () => ({ t: (key: string) => key, language: 'zh-CN', setLanguage: () => undefined }),
}))

import { createActionRegistry } from '../../src/react/actions/registry.js'
import { createBuiltinActions } from '../../src/react/actions/builtin.js'
import { MenuBar } from '../../src/react/workspace/menu-bar.js'

function renderBar(props: Parameters<typeof MenuBar>[0] = {}) {
  const view = render(<MenuBar platform="mac" {...props} />)
  const button = (menuId: string) =>
    view.container.querySelector('[data-canvasforge-menu-button="' + menuId + '"]') as HTMLButtonElement
  const popover = (menuId: string) =>
    view.container.querySelector('[data-canvasforge-menu-popover="' + menuId + '"]') as HTMLElement | null
  const item = (actionId: string) =>
    view.container.querySelector('[data-canvasforge-menu-action="' + actionId + '"]') as HTMLButtonElement | null
  return { view, button, popover, item }
}

describe('MenuBar', () => {
  beforeEach(() => {
    editor.history.canUndo = true
    editor.history.canRedo = false
    editor.backgroundPreview = 'document'
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
  })

  it('picks up actions registered after the first render', async () => {
    const actions = createBuiltinActions()
    const redo = actions.find((action) => action.id === 'edit.redo')
    const registry = createActionRegistry(actions.filter((action) => action.id !== 'edit.redo'))
    const { button, item } = renderBar({ registry })

    fireEvent.click(button('edit'))
    // 未注册时保留一行禁用项 + 理由，而不是从菜单里消失。
    expect(item('edit.redo')?.disabled).toBe(true)
    expect(item('edit.redo')?.getAttribute('title')).toBe('editor.menu.reason.unregistered')

    editor.history.canRedo = true
    // 注册发生在 React 之外（插件 setup 的真实形态），临时打开 act 环境避免噪声告警。
    const previousActEnvironment = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    await act(async () => {
      registry.register(redo!)
    })
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = previousActEnvironment
    await waitFor(() => expect(item('edit.redo')?.disabled).toBe(false))
  })

  it('renders one menubar button per menu with popup semantics', () => {
    const { view, button } = renderBar()
    const bar = view.container.querySelector('[role="menubar"]')
    expect(bar).toBeTruthy()
    expect(view.container.querySelectorAll('[role="menuitem"][aria-haspopup="menu"]')).toHaveLength(5)
    expect(button('edit').getAttribute('aria-expanded')).toBe('false')
  })

  it('opens a menu on click and closes it again', () => {
    const { button, popover } = renderBar()
    fireEvent.click(button('edit'))
    expect(popover('edit')).toBeTruthy()
    expect(button('edit').getAttribute('aria-expanded')).toBe('true')

    fireEvent.click(button('edit'))
    expect(popover('edit')).toBeNull()
  })

  it('disables an unavailable item and explains why', () => {
    editor.history.canUndo = false
    const { button, item } = renderBar()
    fireEvent.click(button('edit'))

    const undo = item('edit.undo')!
    expect(undo.disabled).toBe(true)
    expect(undo.getAttribute('title')).toBe('editor.menu.reason.noHistory')
  })

  it('runs the same editor method the shortcuts call and closes the menu', async () => {
    const { button, item, popover } = renderBar()
    fireEvent.click(button('edit'))
    fireEvent.click(item('edit.undo')!)

    expect(editor.undo).toHaveBeenCalledTimes(1)
    expect(popover('edit')).toBeNull()
  })

  it('renders the platform specific shortcut hint', () => {
    const { button, item } = renderBar()
    fireEvent.click(button('edit'))
    const shortcut = item('edit.undo')!.querySelector('.canvasforge-menu-item-shortcut')
    expect(shortcut?.textContent).toBe('⌘Z')
  })

  it('closes on Escape and gives focus back to the menu button', () => {
    const { button, popover } = renderBar()
    fireEvent.click(button('edit'))
    fireEvent.keyDown(popover('edit')!, { key: 'Escape' })

    expect(popover('edit')).toBeNull()
    expect(document.activeElement).toBe(button('edit'))
  })

  it('moves between top level menus with the arrow keys and keeps the open one in sync', () => {
    const { button, popover } = renderBar()
    fireEvent.click(button('edit'))
    fireEvent.keyDown(button('edit'), { key: 'ArrowRight' })

    expect(popover('select')).toBeTruthy()
    expect(popover('edit')).toBeNull()
    expect(document.activeElement).toBe(button('select'))
  })

  it('opens the menu from the button with ArrowDown and focuses the first enabled item', () => {
    editor.history.canUndo = false
    editor.history.canRedo = true
    const { button, popover, item } = renderBar()
    fireEvent.keyDown(button('edit'), { key: 'ArrowDown' })

    expect(popover('edit')).toBeTruthy()
    // 撤销被禁用时焦点跳到第一个可用项，而不是停在 disabled 按钮上。
    expect(document.activeElement).toBe(item('edit.redo'))
  })

  it('exposes popup ownership via aria-controls and aria-labelledby', () => {
    const { button, popover } = renderBar()
    fireEvent.click(button('view'))

    const popup = popover('view')!
    expect(button('view').getAttribute('aria-controls')).toBe(popup.id)
    expect(popup.getAttribute('aria-labelledby')).toBe(button('view').id)
    expect(popup.getAttribute('role')).toBe('menu')
  })

  it('marks the active background as a checked radio item', () => {
    const { button, item } = renderBar()
    fireEvent.click(button('view'))

    const current = item('view.background.document')!
    expect(current.getAttribute('role')).toBe('menuitemradio')
    expect(current.getAttribute('aria-checked')).toBe('true')
    expect(item('view.background.black')!.getAttribute('aria-checked')).toBeNull()

    fireEvent.click(item('view.background.black')!)
    expect(editor.setBackgroundPreview).toHaveBeenCalledWith('black')
  })

  it('keeps an unregistered action visible as a disabled row with a reason', () => {
    const registry = createActionRegistry(
      createBuiltinActions().filter((entry) => entry.id === 'edit.undo'),
    )
    const { button, item } = renderBar({ registry })
    fireEvent.click(button('select'))

    const missing = item('select.all')!
    expect(missing.disabled).toBe(true)
    expect(missing.getAttribute('title')).toBe('editor.menu.reason.unregistered')
  })

  it('hands action failures to onActionError instead of swallowing them', async () => {
    // 同步 throw 也算失败：它必须走 onActionError，而不是从 click handler 冒出去。
    editor.undo.mockImplementationOnce(() => {
      throw new Error('nope')
    })
    const onActionError = vi.fn()
    const { button, item } = renderBar({ onActionError })

    fireEvent.click(button('edit'))
    fireEvent.click(item('edit.undo')!)

    await vi.waitFor(() => expect(onActionError).toHaveBeenCalledTimes(1))
    expect(onActionError.mock.calls[0]?.[1]).toBe('edit.undo')
  })
})