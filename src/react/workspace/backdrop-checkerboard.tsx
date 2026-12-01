import type { ViewportState } from '../../engine/types.js'

/**
 * CUT-07-BACKDROP-01：透明背景检查棋盘。
 *
 * 只在文档矩形内、引擎画布**之下**渲染（CSS 棋盘），随 pan/zoom 跟随文档矩形；
 * `pointer-events: none`，非 transparent 模式不渲染。画布外仍由 `CanvasClipVeil`
 * 遮住（编辑器背景），不会露出引擎内容。
 */
export function BackdropCheckerboard({
  visible,
  viewport,
  canvas,
}: {
  visible: boolean
  viewport: ViewportState
  canvas: { readonly width: number; readonly height: number }
}): React.ReactNode {
  if (!visible) return null
  return (
    <div
      className="canvasforge-backdrop-checker"
      data-canvasforge-region="backdrop-checker"
      aria-hidden="true"
      style={{
        left: viewport.pan.x,
        top: viewport.pan.y,
        width: Math.max(0, canvas.width * viewport.zoom),
        height: Math.max(0, canvas.height * viewport.zoom),
      }}
    />
  )
}
