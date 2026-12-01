import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react'

import { useI18n } from '../../i18n/index.js'
import { useEditor } from '../editor/editor-context.js'
import {
  builtinActionRegistry,
  detectShortcutPlatform,
  formatShortcut,
  isActionChecked,
  isActionEnabled,
  runAction,
  type ActionDescriptor,
  type ActionRegistry,
  type ShortcutPlatform,
} from '../actions/index.js'
import { APPLICATION_MENUS, type ApplicationMenu } from './menu-model.js'

export interface MenuBarProps {
  /** 动作注册表；缺省是内置注册表（Host 可注入自己的）。 */
  registry?: ActionRegistry
  /** 快捷键文本的平台覆盖；缺省按 navigator 探测（测试要能固定它）。 */
  platform?: ShortcutPlatform
  /** 动作失败的上报出口；缺省写 console.error，绝不吞掉。 */
  onActionError?(error: unknown, actionId: string): void
  className?: string
}

const MENU_ITEM_SELECTOR = '.canvasforge-menu-item:not(:disabled)'

/**
 * 顶部 Application Menu。
 *
 * 与画布、参数栏共用同一个 EditorContext：菜单里点「撤销」和按快捷键走到的是同一个方法，
 * 因此不存在"菜单里能撤、快捷键撤不动"这类分叉。
 *
 * 键盘模型按 WAI-ARIA menubar 惯例：左右在顶层菜单间移动，回车/空格/下箭头展开，
 * 展开后上下移动、Esc 收起并把焦点还给菜单按钮。
 */
export function MenuBar({
  registry = builtinActionRegistry,
  platform,
  onActionError,
  className,
}: MenuBarProps): React.ReactNode {
  const { t } = useI18n()
  const editor = useEditor()
  const [openMenuId, setOpenMenuId] = useState<string | null>(null)
  const barRef = useRef<HTMLDivElement | null>(null)
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>())
  const shortcutPlatform = platform ?? detectShortcutPlatform()
  /*
   * Host 常在首次渲染之后才注册动作（插件 setup、异步加载）。不订阅的话菜单会一直显示
   * 「未注册」——动作明明已经在了。订阅 revision 而不是列表，快照保持稳定引用。
   */
  const registryRevision = useSyncExternalStore(
    useCallback((listener: () => void) => registry.subscribe(listener), [registry]),
    () => registry.revision,
  )

  const focusMenuButton = useCallback((menuId: string) => {
    buttonRefs.current.get(menuId)?.focus()
  }, [])

  const closeMenu = useCallback((restoreFocusTo?: string) => {
    setOpenMenuId(null)
    if (restoreFocusTo !== undefined) focusMenuButton(restoreFocusTo)
  }, [focusMenuButton])

  /*
   * 点外面关闭用捕获阶段：画布的 pointerdown 会 stopPropagation，
   * 冒泡阶段的 document 监听收不到事件，菜单会一直挂着（同 context-menu 的教训）。
   */
  useEffect(() => {
    if (openMenuId === null) return
    const handlePointerDown = (event: PointerEvent): void => {
      const target = event.target as HTMLElement | null
      if (target?.closest('.canvasforge-menu-bar')) return
      setOpenMenuId(null)
    }
    document.addEventListener('pointerdown', handlePointerDown, true)
    return () => document.removeEventListener('pointerdown', handlePointerDown, true)
  }, [openMenuId])

  // 展开后把焦点送到第一个可用项：键盘用户不该再按一次 Tab 才进得去。
  useEffect(() => {
    if (openMenuId === null) return
    const popover = barRef.current?.querySelector<HTMLElement>(
      '[data-canvasforge-menu-popover="' + openMenuId + '"]',
    )
    popover?.querySelector<HTMLButtonElement>(MENU_ITEM_SELECTOR)?.focus()
  }, [openMenuId])

  const activate = useCallback((menuId: string, descriptor: ActionDescriptor) => {
    setOpenMenuId(null)
    focusMenuButton(menuId)
    void runAction(descriptor, editor).catch((error: unknown) => {
      if (onActionError) {
        onActionError(error, descriptor.id)
        return
      }
      console.error('[canvasforge] action "' + descriptor.id + '" failed', error)
    })
  }, [editor, focusMenuButton, onActionError])

  const handleBarKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    const ids = APPLICATION_MENUS.map((menu) => menu.id)
    if (ids.length === 0) return
    if (event.key === 'Escape' && openMenuId !== null) {
      event.preventDefault()
      closeMenu(openMenuId)
      return
    }
    /*
     * 上下箭头在按钮上必须能进菜单：menubar 里按 Down 打开是 WAI-ARIA 的既定行为，
     * 只认回车/空格会让键盘用户以为菜单坏了。
     */
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const source = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-canvasforge-menu-button]')
      const focused = source?.dataset.canvasforgeMenuButton
        ?? ids.find((id) => buttonRefs.current.get(id) === document.activeElement)
      if (focused === undefined) return
      event.preventDefault()
      setOpenMenuId(focused)
      return
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    const focusedIndex = ids.findIndex((id) => buttonRefs.current.get(id) === document.activeElement)
    const anchorIndex = focusedIndex >= 0 ? focusedIndex : 0
    let nextIndex = anchorIndex
    if (event.key === 'ArrowLeft') nextIndex = (anchorIndex - 1 + ids.length) % ids.length
    else if (event.key === 'ArrowRight') nextIndex = (anchorIndex + 1) % ids.length
    else if (event.key === 'Home') nextIndex = 0
    else nextIndex = ids.length - 1
    const nextId = ids[nextIndex]
    if (nextId === undefined) return
    if (openMenuId !== null) setOpenMenuId(nextId)
    focusMenuButton(nextId)
  }, [closeMenu, focusMenuButton, openMenuId])

  const handlePopoverKeyDown = useCallback((menu: ApplicationMenu) => (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const enabledItems = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(MENU_ITEM_SELECTOR))
    const ids = APPLICATION_MENUS.map((entry) => entry.id)
    const index = ids.indexOf(menu.id)
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeMenu(menu.id)
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      if (enabledItems.length === 0) return
      const activeIndex = enabledItems.indexOf(document.activeElement as HTMLButtonElement)
      const delta = event.key === 'ArrowDown' ? 1 : -1
      const nextIndex = activeIndex === -1
        ? (delta === 1 ? 0 : enabledItems.length - 1)
        : (activeIndex + delta + enabledItems.length) % enabledItems.length
      enabledItems[nextIndex]?.focus()
      return
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      event.stopPropagation()
      const target = event.key === 'Home' ? enabledItems[0] : enabledItems[enabledItems.length - 1]
      target?.focus()
      return
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      event.stopPropagation()
      const nextIndex = index === -1
        ? 0
        : (index + (event.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length
      const nextId = ids[nextIndex]
      if (nextId === undefined) return
      setOpenMenuId(nextId)
      focusMenuButton(nextId)
      return
    }
    if (event.key === 'Tab') closeMenu()
  }, [closeMenu, focusMenuButton])

  return (
    <div
      ref={barRef}
      className={className === undefined ? 'canvasforge-menu-bar' : 'canvasforge-menu-bar ' + className}
      data-canvasforge-region="menu-bar"
      data-canvasforge-registry-revision={registryRevision}
      role="menubar"
      aria-label={t('editor.menu.label')}
      onKeyDown={handleBarKeyDown}
    >
      {APPLICATION_MENUS.map((menu) => {
        const open = openMenuId === menu.id
        const label = t(menu.labelKey)
        return (
          // 包裹层只负责定位：role="none" 让它不打断 menubar > menuitem 的归属关系。
          <div key={menu.id} className="canvasforge-menu" role="none" data-canvasforge-menu={menu.id}>
            <button
              type="button"
              role="menuitem"
              id={'canvasforge-menu-button-' + menu.id}
              className="canvasforge-menu-button"
              data-canvasforge-menu-button={menu.id}
              aria-haspopup="menu"
              aria-controls={'canvasforge-menu-popover-' + menu.id}
              aria-expanded={open}
              ref={(node) => {
                if (node) buttonRefs.current.set(menu.id, node)
                else buttonRefs.current.delete(menu.id)
              }}
              onClick={() => setOpenMenuId(open ? null : menu.id)}
            >
              {label}
            </button>
            {open && (
              <div
                className="canvasforge-menu-popover"
                role="menu"
                id={'canvasforge-menu-popover-' + menu.id}
                aria-labelledby={'canvasforge-menu-button-' + menu.id}
                data-canvasforge-menu-popover={menu.id}
                onKeyDown={handlePopoverKeyDown(menu)}
                onPointerDown={(event) => event.stopPropagation()}
              >
                {menu.items.map((item) => {
                  if (item.kind === 'separator') {
                    return <div key={item.id} className="canvasforge-menu-separator" role="separator" />
                  }
                  const registered = registry.has(item.id)
                  const descriptor = registered ? registry.get(item.id) : null
                  const enabled = descriptor !== null && isActionEnabled(descriptor, editor)
                  const checked = descriptor !== null && isActionChecked(descriptor, editor)
                  const itemLabel = descriptor === null ? item.id : t(descriptor.labelKey)
                  const shortcut = descriptor === null || descriptor.shortcut === undefined
                    ? null
                    : formatShortcut(descriptor.shortcut, shortcutPlatform)
                  /*
                   * 未注册的动作不静默消失：留着、禁用、并给出理由。
                   * 菜单里有洞比菜单缺一行更难查（Host 换注册表时尤其如此）。
                   */
                  const reason = descriptor === null
                    ? t('editor.menu.reason.unregistered', { action: item.id })
                    : !enabled && descriptor.disabledReasonKey !== undefined
                      ? t(descriptor.disabledReasonKey)
                      : undefined
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role={checked ? 'menuitemradio' : 'menuitem'}
                      aria-checked={checked ? true : undefined}
                      className="canvasforge-menu-item"
                      data-canvasforge-menu-action={item.id}
                      disabled={!enabled}
                      title={reason}
                      onClick={() => {
                        if (descriptor === null || !enabled) return
                        activate(menu.id, descriptor)
                      }}
                    >
                      <span className="canvasforge-menu-item-label">{itemLabel}</span>
                      {shortcut !== null && (
                        <span className="canvasforge-menu-item-shortcut" aria-hidden="true">{shortcut}</span>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
