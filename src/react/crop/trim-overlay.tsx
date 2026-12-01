import type { TrimRect } from './trim-document.js'

/** CUT-07-TRIM-01：已保存 Trim 的边界预览（外圈暗化 + 虚线框 + 尺寸标签）。 */
export function TrimOverlay({ frame, viewport }: {
  readonly frame: TrimRect
  readonly viewport: { readonly zoom: number; readonly pan: { readonly x: number; readonly y: number } }
}): React.ReactNode {
  return (
    <div className="canvasforge-trim-overlay" data-canvasforge-region="trim-overlay" aria-hidden="true">
      <div
        className="canvasforge-trim-frame"
        style={{
          left: viewport.pan.x + frame.x * viewport.zoom,
          top: viewport.pan.y + frame.y * viewport.zoom,
          width: Math.max(1, frame.width * viewport.zoom),
          height: Math.max(1, frame.height * viewport.zoom),
          boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.35)',
        }}
      >
        <span className="canvasforge-crop-size" data-canvasforge-trim-size>
          {`Trim ${frame.width} × ${frame.height}`}
        </span>
      </div>
    </div>
  )
}
