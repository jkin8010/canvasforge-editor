import type { ResizeMode } from '../../engine/types.js'
import { DEFAULT_RESIZE_MODE } from '../../engine/types.js'
import { useI18n } from '../../i18n/index.js'
import { RESIZE_MODE_KEYS } from './resize-mode-toast.js'

interface StatusBarProps {
  documentName: string
  status: string
  resizeMode?: ResizeMode
  /** 当前画布缩放（1 = 100%）。缺省不显示，避免未接线时出现假数据。 */
  zoom?: number
  /** 文档像素尺寸。 */
  canvasSize?: { readonly width: number; readonly height: number }
}

export function StatusBar({
  documentName,
  status,
  resizeMode = DEFAULT_RESIZE_MODE,
  zoom,
  canvasSize,
}: StatusBarProps): React.ReactNode {
  const { t } = useI18n()
  return (
    <div className="canvasforge-status-bar" data-canvasforge-region="status-bar" role="status">
      {/* 缩放与尺寸放在最左：与 Photoshop/PhotoCraft 的惯例一致，用户扫视时最先看到。 */}
      {zoom !== undefined && (
        <span className="canvasforge-status-zoom" data-canvasforge-status-zoom={Math.round(zoom * 100)}>
          {Math.round(zoom * 100)}%
        </span>
      )}
      {canvasSize && (
        <span className="canvasforge-status-size" data-canvasforge-status-size>
          {canvasSize.width} × {canvasSize.height}
        </span>
      )}
      <span className="canvasforge-status-document">{documentName}</span>
      <span
        className="canvasforge-status-resize-mode"
        data-canvasforge-region="status-resize-mode"
        data-resize-mode={resizeMode}
      >
        {t('editor.resizeMode.status', { mode: t(RESIZE_MODE_KEYS[resizeMode]) })}
      </span>
      <span className="canvasforge-status-state">{status}</span>
    </div>
  )
}
