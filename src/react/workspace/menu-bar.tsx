import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react'

import { useI18n } from '../../i18n/index.js'
import { useEditor } from '../editor/editor-context.js'
import { isActiveEditorKeyboardScope } from '../editor/editor-keyboard-scope.js'
import { isTextEntryTarget } from '../editor/text-entry.js'
import {
  detectShortcutPlatform,
  findShortcutAction,
  formatAriaShortcut,
  formatShortcut,
  getDefaultActionRegistry,
  isActionChecked,
  isActionEnabled,
  runAction,
  type ActionDescriptor,
  type ActionRegistry,
  type ShortcutPlatform,
} from '../actions/index.js'
import { APPLICATION_MENUS, type ApplicationMenu } from './menu-model.js'

export interface MenuBarProps {
  /**
   * 动作注册表；缺省是进程内共享的内置注册表（`getDefaultActionRegistry()`）。
   *
   * 缺省值与 `EditorProvider` 的快捷键分发是同一个实例——两边各建一个，
   * Host 往其中一个追加动作后另一半就看不见，于是"菜单里有、快捷键按不动"。
   *
   * 这份共享实例是**可变**的：Host 应当注入自己的工作台级注册表
   * （`<EditorWorkspace actionRegistry>` 会同时传给菜单栏与 provider），
   * 不要直接 register 到共享实例上——会泄漏到嵌套的 Mask 弹窗工作台，
   * 并在 StrictMode/HMR 重跑 effect 时撞上重复 ID 抛错。
   */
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
  registry: injectedRegistry,
  platform,
  onActionError,
  className,
}: MenuBarProps): React.ReactNode {
  const { t } = useI18n()
  const editor = useEditor()
  /*
   * 缺省用进程内共享的内置注册表：EditorProvider 的快捷键分发读的是同一个实例，
   * 否则「菜单里有、快捷键按不动」这条分叉会在 Host 追加动作后重新出现。
   * 注入时必须同时交给 EditorWorkspace（它会一起传给 provider）——只换菜单栏这一边，
   * 结果是"菜单里没有、快捷键却能按"的相反分叉。
   */
  const registry = useMemo(
    () => injectedRegistry ?? getDefaultActionRegistry(),
    [injectedRegistry],
  )
  const [openMenuId, setOpenMenuId] = useState<string | null>(null)
  /*
   * menubar 是单个 Tab 停靠点（WAI-ARIA roving tabIndex）：五个按钮都进 Tab 序列时，
   * 键盘用户要按五次 Tab 才能穿过菜单栏，而 Tab 的语义是"离开这一组"。
   */
  const [focusMenuId, setFocusMenuId] = useState<string>(APPLICATION_MENUS[0]?.id ?? '')
  /** 展开后焦点落在第一项还是最后一项：ArrowDown 进首项，ArrowUp 进末项。 */
  const openFocusRef = useRef<'first' | 'last'>('first')
  /** 上一次的展开菜单：区分"刚打开"与"在两个已展开菜单间切换"。 */
  const previousOpenMenuRef = useRef<string | null>(null)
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
    /* getServerSnapshot：SSR/水合时没有订阅，也没有 revision 变化，返回同一个数就够。 */
    () => registry.revision,
  )

  const focusMenuButton = useCallback((menuId: string) => {
    buttonRefs.current.get(menuId)?.focus()
  }, [])

  /** 把焦点送进某个菜单的首/末个可用项；没有可聚焦项时返回 false。 */
  const focusPopoverItem = useCallback((menuId: string, which: 'first' | 'last'): boolean => {
    const popover = barRef.current?.querySelector<HTMLElement>(
      '[data-canvasforge-menu-popover="' + menuId + '"]',
    )
    const items = popover?.querySelectorAll<HTMLButtonElement>(MENU_ITEM_SELECTOR)
    if (items === undefined || items.length === 0) return false
    const target = which === 'last' ? items[items.length - 1] : items[0]
    target?.focus()
    return target !== undefined
  }, [])

  const closeMenu = useCallback((restoreFocusTo?: string) => {
    setOpenMenuId(null)
    if (restoreFocusTo !== undefined) {
      setFocusMenuId(restoreFocusTo)
      focusMenuButton(restoreFocusTo)
    }
  }, [focusMenuButton])

  /*
   * 点外面关闭用捕获阶段：画布的 pointerdown 会 stopPropagation，
   * 冒泡阶段的 document 监听收不到事件，菜单会一直挂着（同 context-menu 的教训）。
   */
  useEffect(() => {
    if (openMenuId === null) return
    const handlePointerDown = (event: PointerEvent): void => {
      /*
       * 只认"点在本 bar 内"：用 closest('.canvasforge-menu-bar') 会把别的工作台
       * （mask 弹窗里内嵌的那一个）也算作内部点击。
       */
      if (event.target instanceof Node && barRef.current?.contains(event.target) === true) return
      setOpenMenuId(null)
    }
    document.addEventListener('pointerdown', handlePointerDown, true)
    return () => document.removeEventListener('pointerdown', handlePointerDown, true)
  }, [openMenuId])

  // 展开后把焦点送到第一个可用项：键盘用户不该再按一次 Tab 才进得去。
  useEffect(() => {
    const previous = previousOpenMenuRef.current
    previousOpenMenuRef.current = openMenuId
    if (openMenuId === null) return
    /*
     * 在已展开的菜单之间左右切换时，焦点留在顶部按钮上（键盘模型里的 menubar 项），
     * 只有"从关闭状态打开"才把焦点送进列表。否则左右切换会被列表抢走焦点。
     */
    if (previous !== null && openFocusRef.current === 'first') return
    /*
     * 无论有没有可聚焦项都要复位：整菜单全禁用（例如没有裁切草稿时的 Image 菜单）
     * 若把 'last' 留到下一次展开，之后的左右切换会把焦点拽进新菜单的最后一项。
     */
    const which = openFocusRef.current
    openFocusRef.current = 'first'
    focusPopoverItem(openMenuId, which)
  }, [focusPopoverItem, openMenuId])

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


  /*
   * 快捷键分发：菜单右侧画出来的 ⌘Z 必须真的能按。
   *
   * 只给"没人认领"的组合兜底。EditorProvider 的全局快捷键监听装在 window 的捕获阶段，
   * 并且会 preventDefault 掉 undo/redo/选区/删除这些内建组合；捕获先于冒泡，所以这些组合
   * 到本监听时已被标成 defaultPrevented，不会再执行第二遍。Host 注入的动作（快捷键是菜单
   * 唯一入口的那种）才会落到这里——正是"菜单写着快捷键、按下去没反应"的那一类。
   *
   * 作用域判定：菜单条只对自己所在的工作台负责。嵌套的蒙版编辑弹窗是另一个
   * data-canvasforge-workspace-scope，焦点在那边时本监听必须让开，否则会去改外层文档。
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.repeat) return
      if (isTextEntryTarget(event.target)) return
      /*
       * 作用域判定以 provider 的键盘作用域栈为准（isActiveEditorKeyboardScope）：
       * 只看 DOM 焦点会漏两种情形——嵌套工作台的前台焦点可能落在它的弹窗外壳（属于外层 DOM）
       * 或 body 上，外层菜单条就会替内层文档执行动作；两个工作台都没焦点时两份监听还会都放行。
       * DOM 比较保留为额外的限制（同一作用域内的不同子树仍要自己管自己）。
       */
      const ownScopeElement = barRef.current?.closest('[data-canvasforge-workspace-scope]') ?? null
      const ownScopeId = ownScopeElement?.getAttribute('data-canvasforge-workspace-scope') ?? null
      if (ownScopeId !== null && !isActiveEditorKeyboardScope(ownScopeId)) return
      const active = document.activeElement
      if (ownScopeElement !== null && active instanceof Element) {
        const activeScope = active.closest('[data-canvasforge-workspace-scope]')
        if (activeScope !== null && activeScope !== ownScopeElement) return
      }
      /*
       * 不预设"必须带修饰键"：ActionShortcut 里 mod 是可选的，fmt 也照样渲染 Shift+Del / F2。
       * 这里只管"描述符能命中就执行"，否则菜单上写着、按下去没反应——正是本监听要消灭的那类分叉。
       */
      /*
       * 门禁作为查找条件：禁用的候选不该遮住后面同键位、但确实可用的动作。
       * 只有真的没人能跑，才把按键交还给浏览器/系统。
       */
      const descriptor = findShortcutAction(registry.list(), event, shortcutPlatform, (candidate) =>
        isActionEnabled(candidate, editor),
      )
      if (descriptor === undefined) return
      event.preventDefault()
      void runAction(descriptor, editor).catch((error: unknown) => {
        if (onActionError) {
          onActionError(error, descriptor.id)
          return
        }
        console.error('[canvasforge] action "' + descriptor.id + '" failed', error)
      })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [editor, onActionError, registry, registryRevision, shortcutPlatform])

  const handleBarKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    const ids = APPLICATION_MENUS.map((menu) => menu.id)
    if (ids.length === 0) return
    if (event.key === 'Escape' && openMenuId !== null) {
      event.preventDefault()
      closeMenu(openMenuId)
      return
    }
    /*
     * 回车/空格必须显式处理：画布的空格平移监听挂在自己的容器上，会 preventDefault，
     * 原生 keyup 的 click 就永远不会发生——菜单按钮因此"空格没反应"。
     * 这里自己开合并 stopPropagation，免得空格同时把画布切进平移模式。
     */
    if (event.key === 'Enter' || event.key === ' ') {
      const source = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-canvasforge-menu-button]')
      const id = source?.dataset.canvasforgeMenuButton
      if (id === undefined) return
      event.preventDefault()
      event.stopPropagation()
      setFocusMenuId(id)
      setOpenMenuId(openMenuId === id ? null : id)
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
      const entering = event.key === 'ArrowUp' ? 'last' : 'first'
      /*
       * 菜单已经展开时 setOpenMenuId 是同一个值，React 会 bail out，展开后的焦点 effect
       * 也不会重跑——键盘用户就卡在按钮上。这种情况直接手动把焦点送进列表。
       */
      if (openMenuId === focused) {
        /*
         * 这里必须无条件 return：菜单已经展开时 setOpenMenuId 是同一个值，React 会 bail out，
         * 展开后的焦点 effect 不会重跑。若菜单此刻全禁用（没有可聚焦项）还往下走，
         * 就会把 openFocusRef 留成 'last' 且没人消费它——下一次左右切换时焦点会莫名其妙
         * 跳进新菜单的最后一项。没有可聚焦项时什么都不做，也不改 ref。
         */
        focusPopoverItem(focused, entering)
        return
      }
      openFocusRef.current = entering
      setFocusMenuId(focused)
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
    setFocusMenuId(nextId)
    focusMenuButton(nextId)
  }, [closeMenu, focusMenuButton, focusPopoverItem, openMenuId])

  const handlePopoverKeyDown = useCallback((menu: ApplicationMenu) => (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const enabledItems = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(MENU_ITEM_SELECTOR))
    const ids = APPLICATION_MENUS.map((entry) => entry.id)
    const index = ids.indexOf(menu.id)
    /*
     * 回车/空格必须在这里显式激活菜单项：crop-options 的 Enter 处理装在 window 捕获阶段，
     * 点开 Edit 菜单按回车时它会先 preventDefault（原生 click 因此不触发），
     * 菜单项的 onClick 永远不会跑，Undo 反倒被执行成「应用裁切」。
     * 那一侧也加了「菜单栏内的按键与我无关」的判定，两边一起兜底。
     */
    if (event.key === 'Enter' || event.key === ' ') {
      const active = document.activeElement
      const actionId = active instanceof HTMLElement ? active.dataset.canvasforgeMenuAction : undefined
      if (
        active instanceof HTMLButtonElement
        && event.currentTarget.contains(active)
        && actionId !== undefined
        && !active.disabled
      ) {
        event.preventDefault()
        event.stopPropagation()
        if (registry.has(actionId)) activate(menu.id, registry.get(actionId))
      }
      return
    }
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
    if (event.key === 'Tab') {
      /*
       * 先把焦点还给菜单按钮再收起：菜单项会在同一次提交里卸载，
       * 焦点若留在已卸载节点上会掉回 document.body，浏览器的 Tab 就要从文档开头重来。
       */
      closeMenu(menu.id)
    }
  }, [activate, closeMenu, focusMenuButton, registry])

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
              tabIndex={menu.id === focusMenuId ? 0 : -1}
              onFocus={() => setFocusMenuId(menu.id)}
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
              >
                {menu.items.map((item) => {
                  if (item.kind === 'separator') {
                    return <div key={item.id} className="canvasforge-menu-separator" role="separator" />
                  }
                  const registered = registry.has(item.id)
                  const descriptor = registered ? registry.get(item.id) : null
                  const enabled = descriptor !== null && isActionEnabled(descriptor, editor)
                  /*
                   * 单选组必须整组同 role：只给选中项 menuitemradio、兄弟项 menuitem，
                   * 屏幕阅读器就不会把它读成"三选一"，而是"一个单选 + 三个普通项"。
                   */
                  const selectable = descriptor !== null && descriptor.isChecked !== undefined
                  const checked = descriptor !== null && isActionChecked(descriptor, editor)
                  const itemLabel = descriptor === null ? item.id : t(descriptor.labelKey)
                  const shortcut = descriptor === null || descriptor.shortcut === undefined
                    ? null
                    : formatShortcut(descriptor.shortcut, shortcutPlatform)
                  /*
                   * 未注册的动作不静默消失：留着、禁用、并给出理由。
                   * 菜单里有洞比菜单缺一行更难查（Host 换注册表时尤其如此）。
                   */
                  let reason: string | undefined
                  if (descriptor === null) {
                    reason = t('editor.menu.reason.unregistered', { action: item.id })
                  } else if (!enabled) {
                    const reasonKey = descriptor.disabledReason?.(editor) ?? descriptor.disabledReasonKey
                    if (reasonKey !== undefined) reason = t(reasonKey)
                  }
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role={selectable ? 'menuitemradio' : 'menuitem'}
                      aria-checked={selectable ? checked : undefined}
                      className="canvasforge-menu-item"
                      data-canvasforge-menu-action={item.id}
                      /* AT 只认 ARIA 键名（Meta+Z），不认画面上的 ⇧⌘Z。 */
                      aria-keyshortcuts={descriptor?.shortcut === undefined ? undefined : formatAriaShortcut(descriptor.shortcut, shortcutPlatform)}
                      disabled={!enabled}
                      title={reason}
                      /* 原生 disabled 的按钮在部分 AT 里读不到 title：把理由并进可访问名。 */
                      aria-label={reason === undefined ? undefined : itemLabel + ' — ' + reason}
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
