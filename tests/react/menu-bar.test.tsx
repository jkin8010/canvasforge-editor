// @vitest-environment jsdom
// 0.3.0-alpha：Application Menu 的交互与 WAI-ARIA menubar 键盘模型。
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { activateEditorKeyboardScope, registerEditorKeyboardScope } from '../../src/react/editor/editor-keyboard-scope.js'

const editor = vi.hoisted(() => {
  const history = { canUndo: true, canRedo: false }
  return {
    history,
    undo: vi.fn(async () => {}),
    redo: vi.fn(async () => {}),
    editTarget: null as unknown,
    selection: [] as string[],
    document: { canvas: { width: 8, height: 8 }, layers: {}, assets: {} } as unknown,
    processor: null as unknown,
    cropNoticeKey: null as string | null,
    warpControlId: null as string | null,
    selectionCommands: { selectAll: vi.fn(), invertSelection: vi.fn(), deselect: vi.fn() },
    cropFrame: null as unknown,
    trimEditing: false,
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
    expect(undo.getAttribute('title')).toBe('editor.menu.reason.noUndoHistory')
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
    // 同组兄弟项也必须是 menuitemradio + aria-checked=false：只给选中项 role，
    // 屏幕阅读器就听不出"四选一"。
    const sibling = item('view.background.black')!
    expect(sibling.getAttribute('role')).toBe('menuitemradio')
    expect(sibling.getAttribute('aria-checked')).toBe('false')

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

  it('keeps a single Tab stop on the menubar (roving tabindex)', () => {
    const { button } = renderBar()
    const stops = ['edit', 'select', 'image', 'layer', 'view']
      .map((id) => button(id).getAttribute('tabindex'))
    expect(stops.filter((value) => value === '0')).toHaveLength(1)
    expect(stops[0]).toBe('0')

    fireEvent.focus(button('layer'))
    expect(button('layer').getAttribute('tabindex')).toBe('0')
    expect(button('edit').getAttribute('tabindex')).toBe('-1')
  })

  it('opens from ArrowUp with focus on the last enabled item', () => {
    const { button, popover } = renderBar()
    fireEvent.keyDown(button('view'), { key: 'ArrowUp' })
    expect(popover('view')).toBeTruthy()
    expect(document.activeElement).toBe(
      popover('view')!.querySelectorAll('.canvasforge-menu-item:not(:disabled)')[3],
    )
  })

  it('cycles inside the popover with arrows, jumps with Home/End, and closes on Tab', () => {
    editor.history.canUndo = false
    editor.history.canRedo = true
    const { button, popover, item } = renderBar()
    fireEvent.keyDown(button('edit'), { key: 'ArrowDown' })
    const menu = popover('edit')!

    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(item('edit.undo')!.disabled ? item('edit.redo') : item('edit.undo'))
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    // 只有一项可用时 ArrowDown 必须回到它自己（循环），而不是把焦点丢到 body。
    expect(document.activeElement).toBe(item('edit.redo'))
    fireEvent.keyDown(menu, { key: 'Home' })
    expect(document.activeElement).toBe(item('edit.redo'))
    fireEvent.keyDown(menu, { key: 'End' })
    expect(document.activeElement).toBe(item('edit.redo'))

    fireEvent.keyDown(menu, { key: 'Tab' })
    expect(popover('edit')).toBeNull()
  })

  it('switches menus from inside the popover with ArrowLeft/ArrowRight', () => {
    const { button, popover } = renderBar()
    fireEvent.click(button('image'))
    fireEvent.keyDown(popover('image')!, { key: 'ArrowRight' })

    expect(popover('layer')).toBeTruthy()
    expect(popover('image')).toBeNull()
    expect(document.activeElement).toBe(button('layer'))
  })

  it('closes when the pointer goes down outside this bar', () => {
    const { view, button, popover } = renderBar()
    fireEvent.click(button('edit'))
    expect(popover('edit')).toBeTruthy()

    fireEvent.pointerDown(document.body)
    expect(popover('edit')).toBeNull()
    expect(view.container.querySelector('[role="menubar"]')).toBeTruthy()
  })

  it('exposes the disabled reason to assistive tech as well as the tooltip', () => {
    editor.history.canUndo = false
    const { button, item } = renderBar()
    fireEvent.click(button('edit'))
    const undo = item('edit.undo')!
    expect(undo.getAttribute('title')).toBe('editor.menu.reason.noUndoHistory')
    expect(undo.getAttribute('aria-label')).toBe('editor.action.undo — editor.menu.reason.noUndoHistory')
  })

  it('explains that crop apply is unavailable while Trim editing is active', () => {
    editor.cropFrame = { x: 0, y: 0, width: 8, height: 8 }
    editor.trimEditing = true
    const { button, item } = renderBar()
    fireEvent.click(button('image'))
    const apply = item('image.crop.apply')!
    expect(apply.disabled).toBe(true)
    expect(apply.getAttribute('title')).toBe('editor.menu.reason.trimEditing')

    editor.trimEditing = false
    editor.cropFrame = null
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
  it('restores focus to the menu button when Tab closes the popover', () => {
    const { button, item } = renderBar()
    fireEvent.click(button('edit'))
    const undo = item('edit.undo')!
    undo.focus()
    fireEvent.keyDown(undo, { key: 'Tab' })
    // 菜单项会在同一次提交里卸载：焦点必须先回到按钮，否则会掉到 document.body，
    // 浏览器的 Tab 又得从文档开头数起。
    expect(document.activeElement).toBe(button('edit'))
  })

  it('enters the open menu with ArrowDown after switching menus', () => {
    const { button, item } = renderBar()
    fireEvent.click(button('edit'))
    const undo = item('edit.undo')!
    undo.focus()
    // ←/→ 切换后焦点留在按钮上（不抢焦点），此时按 ↓ 必须进得去：
    // setOpenMenuId 是同一个值时 React 会 bail out，展开 effect 不会重跑。
    fireEvent.keyDown(undo, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(button('select'))
    fireEvent.keyDown(button('select'), { key: 'ArrowDown' })
    expect(document.activeElement).toBe(item('select.all'))
  })

  it('activates the focused item with Enter and Space', async () => {
    const { button, item } = renderBar()
    fireEvent.click(button('edit'))
    const undo = item('edit.undo')!
    undo.focus()
    fireEvent.keyDown(undo, { key: 'Enter' })
    await vi.waitFor(() => expect(editor.undo).toHaveBeenCalledTimes(1))

    // redo 默认是禁用的（canRedo=false）：禁用项不接收焦点，也无法被激活。
    editor.history.canRedo = true
    fireEvent.click(button('edit'))
    const redo = item('edit.redo')!
    redo.focus()
    fireEvent.keyDown(redo, { key: ' ' })
    await vi.waitFor(() => expect(editor.redo).toHaveBeenCalledTimes(1))
  })

  /*
   * 快捷键分发：菜单右侧画出来的组合必须真的能按。
   * 内建组合由 EditorProvider 的捕获阶段处理并 preventDefault，所以这里只测
   * "没人认领"的 Host 注入动作——那正是"菜单写着 ⌘J、按下去没反应"的一类。
   */
  it('runs an injected action from its shortcut', async () => {
    const run = vi.fn()
    const registry = createActionRegistry([
      { id: 'host.export', labelKey: 'editor.action.export', group: 'edit', shortcut: { key: 'j', mod: true }, run },
    ])
    renderBar({ registry })

    const event = fireEvent.keyDown(window, { key: 'j', metaKey: true })
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1))
    // 命中后必须 preventDefault：否则浏览器会继续处理这个组合（比如打开下载面板）。
    expect(event).toBe(false)
  })

  it('runs a key that only exists as an alias, without rendering a second row', async () => {
    const run = vi.fn()
    const registry = createActionRegistry([
      {
        id: 'edit.redo',
        labelKey: 'editor.action.redo',
        group: 'edit',
        shortcut: { key: 'z', mod: true, shift: true },
        aliases: [{ key: 'y', mod: true }],
        run,
      },
    ])
    const { button, item } = renderBar({ registry, platform: 'other' })
    fireEvent.click(button('edit'))

    // 备用键位只参与分发：菜单右侧仍然只写主键位，也不会多出一行同样的项。
    expect(item('edit.redo')?.querySelector('.canvasforge-menu-item-shortcut')?.textContent).toBe('Ctrl+Shift+Z')

    const event = fireEvent.keyDown(window, { key: 'y', ctrlKey: true })
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1))
    expect(event).toBe(false)
  })

  it('does not let a disabled action shadow an enabled one on the same key', async () => {
    const disabledRun = vi.fn()
    const enabledRun = vi.fn()
    const registry = createActionRegistry([
      {
        id: 'host.disabled',
        labelKey: 'editor.action.disabled',
        group: 'edit',
        shortcut: { key: 'j', mod: true },
        isEnabled: () => false,
        run: disabledRun,
      },
      {
        id: 'host.enabled',
        labelKey: 'editor.action.enabled',
        group: 'edit',
        shortcut: { key: 'j', mod: true },
        run: enabledRun,
      },
    ])
    renderBar({ registry })
    // 禁用的那条先注册：门禁必须发生在查找里，否则按键被吞掉、后面的动作永远轮不到。
    expect(fireEvent.keyDown(window, { key: 'j', metaKey: true })).toBe(false)
    await vi.waitFor(() => expect(enabledRun).toHaveBeenCalledTimes(1))
    expect(disabledRun).not.toHaveBeenCalled()
  })

  it('leaves the key alone when the action is disabled', () => {
    const run = vi.fn()
    const registry = createActionRegistry([
      {
        id: 'host.export',
        labelKey: 'editor.action.export',
        group: 'edit',
        shortcut: { key: 'j', mod: true },
        disabledReasonKey: 'editor.menu.reason.noImageLayer',
        isEnabled: () => false,
        run,
      },
    ])
    renderBar({ registry })
    // 禁用时不抢按键：事件保持可传播，浏览器的默认行为仍然是用户的。
    expect(fireEvent.keyDown(window, { key: 'j', metaKey: true })).toBe(true)
    expect(run).not.toHaveBeenCalled()
  })

  it('does not double-handle a combination someone already claimed', () => {
    const run = vi.fn()
    const registry = createActionRegistry([
      { id: 'host.export', labelKey: 'editor.action.export', group: 'edit', shortcut: { key: 'j', mod: true }, run },
    ])
    renderBar({ registry })

    // EditorProvider（或其他宿主监听器）已经 preventDefault 过：说明有人认领了。
    const claimed = new KeyboardEvent('keydown', { key: 'j', metaKey: true, bubbles: true, cancelable: true })
    claimed.preventDefault()
    window.dispatchEvent(claimed)
    expect(run).not.toHaveBeenCalled()
  })

  it('ignores plain keys, repeats, and text entry', () => {
    const run = vi.fn()
    const registry = createActionRegistry([
      { id: 'host.export', labelKey: 'editor.action.export', group: 'edit', shortcut: { key: 'j', mod: true }, run },
    ])
    const { view } = renderBar({ registry })

    // 没有修饰键：不该当作快捷键。
    fireEvent.keyDown(window, { key: 'j' })
    // 长按重复触发：只认第一次。
    fireEvent.keyDown(window, { key: 'j', metaKey: true, repeat: true })
    // 文本录入：⌘J 在输入框里是系统行为（mac 上是"跳到最后一条通知"），不能抢。
    const input = document.createElement('input')
    input.type = 'text'
    view.container.appendChild(input)
    fireEvent.keyDown(input, { key: 'j', metaKey: true })
    expect(run).not.toHaveBeenCalled()
  })

  it('stays out of a nested workspace scope', () => {
    const run = vi.fn()
    const registry = createActionRegistry([
      { id: 'host.export', labelKey: 'editor.action.export', group: 'edit', shortcut: { key: 'j', mod: true }, run },
    ])
    const { view } = renderBar({ registry })
    const disposeOuter = registerEditorKeyboardScope('outer')
    const disposeInner = registerEditorKeyboardScope('inner')
    // 外层工作台作用域：菜单条属于它。
    view.container.setAttribute('data-canvasforge-workspace-scope', 'outer')
    // 内嵌的蒙版弹窗是另一个作用域：焦点在那边时，外层菜单条必须让开。
    const inner = document.createElement('div')
    inner.setAttribute('data-canvasforge-workspace-scope', 'inner')
    // div 默认可聚焦性为 false：不设 tabindex 时 .focus() 不生效，activeElement 还是 body。
    inner.tabIndex = -1
    view.container.appendChild(inner)
    view.container.tabIndex = -1

    // 内层工作台是当前键盘作用域（provider 后注册）。
    inner.focus()
    expect(document.activeElement).toBe(inner)
    activateEditorKeyboardScope('inner')
    fireEvent.keyDown(window, { key: 'j', metaKey: true })
    expect(run).not.toHaveBeenCalled()

    // 焦点与作用域都回到外层后，同一个组合才归本菜单条管。
    view.container.focus()
    activateEditorKeyboardScope('outer')
    fireEvent.keyDown(window, { key: 'j', metaKey: true })
    expect(run).toHaveBeenCalledTimes(1)
    disposeInner()
    disposeOuter()
  })

  it('tells assistive tech which keys activate an item', () => {
    // 读屏用户拿不到右侧的快捷键列：aria-keyshortcuts 是唯一通路，用 ARIA 键名而不是 ⌘Z。
    const { button, item } = renderBar()
    fireEvent.click(button('edit'))
    expect(item('edit.undo')?.getAttribute('aria-keyshortcuts')).toBe('Meta+Z')
  })

  it('opens a menu with Space and stops the canvas from claiming it', () => {
    // 画布的空格是抓手平移：菜单按钮上的空格必须是"展开菜单"。
    const { button, popover } = renderBar()
    const event = fireEvent.keyDown(button('edit'), { key: ' ' })
    expect(event).toBe(false)
    expect(popover('edit')).not.toBeNull()
  })

  it('runs a modifier-less shortcut that the menu advertises', async () => {
    const run = vi.fn()
    const registry = createActionRegistry([
      { id: 'host.rename', labelKey: 'editor.action.export', group: 'edit', shortcut: { key: 'F2' }, run },
    ])
    renderBar({ registry })
    // 没有 mod 的快捷键（F2、Shift+Delete）以前只画在菜单上、按下去没反应。
    expect(fireEvent.keyDown(window, { key: 'F2' })).toBe(false)
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1))
  })
});
