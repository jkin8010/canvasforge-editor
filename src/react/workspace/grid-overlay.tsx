import { DEFAULT_GRID_SIZE } from '../../core/index.js'
import type { EditorDocument } from '../../core/index.js'
import type { ViewportState } from '../../engine/types.js'

export function GridOverlay({
  viewport,
  document,
}: {
  viewport: ViewportState
  document: EditorDocument
}): React.ReactNode {
  /*
   * 网格间距是文档坐标（10px），不放宽。但**可见性**要跟着缩放走。
   *
   * 缩小到 47% 时格距只剩 4.7 屏幕像素，整幅画面被糊成一层细网，看图成了负担。
   * 网格是放大后做像素对齐用的辅助线，看不清格子的时候它只有副作用，
   * 所以低于 ~24 屏幕像素/格（约 240% 缩放）直接不渲染。
   */
  const size = viewport.zoom * DEFAULT_GRID_SIZE
  if (size < 24) return null
  return (
    <div
      className="canvasforge-grid-overlay"
      aria-hidden="true"
      data-document-size={`${document.canvas.width}x${document.canvas.height}`}
      data-grid-size={DEFAULT_GRID_SIZE}
      style={{
        backgroundSize: `${size}px ${size}px`,
        backgroundPosition: `${viewport.pan.x}px ${viewport.pan.y}px`,
        opacity: 0.18,
      }}
    />
  )
}
