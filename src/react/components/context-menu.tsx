import { createPortal } from 'react-dom'
import { useEffect, useRef, type ReactNode } from 'react'

export interface ContextMenuItem {
  id: string
  label: string
  disabled?: boolean
  /** 可选的原生 title（禁用原因的本地化提示）。 */
  title?: string
  /** 可选的稳定测试/验收属性（渲染为 `data-canvasforge-layer-action`）。 */
  dataAction?: string
  onSelect(): void
}

export function ContextMenu({
  x,
  y,
  items,
  onClose,
}: {
  x: number
  y: number
  items: readonly ContextMenuItem[]
  onClose(): void
}): ReactNode {

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent): void => {
      /*
       * 用 DOM 判定而不是 ref.contains。
       *
       * 捕获阶段的 pointerdown 早于 React 挂载完成时的 ref 赋值，
       * 某些时序下 menuRef 还是 null，`contains` 恒为 false —— 菜单会在
       * 自己身上按下时就被关掉，点击项自然没有反应。
       */
      const target = event.target as HTMLElement | null
      if (target?.closest('.canvasforge-context-menu')) return
      onClose()
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    /*
     * 捕获阶段监听。
     *
     * 画布的 pointerdown 会 stopPropagation（避免同一个手势被多个工具接走），
     * 冒泡阶段挂在 document 上的监听因此收不到事件——菜单点了外面也不关。
     * 捕获阶段在 React 根容器之前执行，不受影响。
     */
    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [onClose])

  if (typeof document === 'undefined') return null
  const portalTarget = document.querySelector<HTMLElement>('.canvasforge-editor-workspace') ?? document.body
  /*
   * 菜单很高（图层动作有几十项）。只按 item 数量 clamp top 会把菜单推到视口上方，
   * Playwright/用户都点不到；这里固定 top 后可滚动，宽度按真实最小宽度 clamp。
   */
  const left = Math.max(8, Math.min(x, window.innerWidth - 196))
  const top = Math.max(8, Math.min(y, window.innerHeight - 160))
  return createPortal(
    <div
      className="canvasforge-context-menu"
      role="menu"
      style={{ left, top, maxHeight: Math.max(120, window.innerHeight - top - 8), overflowY: 'auto' }}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          title={item.title}
          data-canvasforge-layer-action={item.dataAction}
          onClick={() => {
            onClose()
            item.onSelect()
          }}
        >
          {item.label}
        </button>
      ))}
    </div>,
    portalTarget,
  )
}
