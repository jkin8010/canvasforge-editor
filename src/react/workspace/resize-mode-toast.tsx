import { useEffect } from 'react'
import type { ResizeMode } from '../../engine/types.js'
import { useI18n } from '../../i18n/index.js'

/** 各尺寸模式对应的 i18n key（规范命名空间 `editor.*`）。 */
export const RESIZE_MODE_KEYS: Record<ResizeMode, string> = {
  size: 'editor.resizeMode.size',
  scale: 'editor.resizeMode.scale',
}

export interface ResizeModeNotice {
  /** 每次模式变化自增，用于重启自动消失计时（同一模式再次切换也会有新 id）。 */
  id: number
  mode: ResizeMode
}

interface ResizeModeToastProps {
  notice: ResizeModeNotice | null
  onDismiss(): void
  durationMs?: number
}

/**
 * resize 模式切换提示。
 *
 * 无障碍与交互约束：`role="status"` + `aria-live="polite"`（读屏可感知）、
 * `pointer-events: none` 且内部无 tabbable 元素（不抢焦点、不阻塞画布操作）、
 * 自动消失（`durationMs` 后回调 dismiss，卸载时清理计时器）。
 */
export function ResizeModeToast({
  notice,
  onDismiss,
  durationMs = 2400,
}: ResizeModeToastProps): React.ReactNode {
  const { t } = useI18n()
  const noticeId = notice?.id ?? null
  useEffect(() => {
    if (noticeId === null) return
    const timer = globalThis.setTimeout(onDismiss, durationMs)
    return () => globalThis.clearTimeout(timer)
  }, [noticeId, durationMs, onDismiss])

  if (!notice) return null
  return (
    <div
      className="canvasforge-resize-mode-toast"
      data-canvasforge-region="resize-mode-toast"
      data-resize-mode={notice.mode}
      role="status"
      aria-live="polite"
    >
      {t('editor.resizeMode.toast', { mode: t(RESIZE_MODE_KEYS[notice.mode]) })}
    </div>
  )
}
