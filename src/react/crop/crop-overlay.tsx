import { useRef, type PointerEvent as ReactPointerEvent } from 'react'
import type { CropHandle, CropRect } from './crop-document.js'
import { isPointInCropRect, moveCropRect, resizeCropRect } from './crop-document.js'

/** CUT-07：画布上的裁切框 overlay（暗化遮罩 + 虚线框 + 尺寸标签 + 四角/四边控制点）。 */

export interface CropOverlayViewport {
  readonly zoom: number
  readonly pan: { readonly x: number; readonly y: number }
}

export interface CropOverlayProps {
  readonly frame: CropRect
  readonly viewport: CropOverlayViewport
  readonly canvas: { readonly width: number; readonly height: number }
  readonly aspectRatio: number | null
  readonly onFrameChange: (frame: CropRect) => void
  readonly onCommit: (frame: CropRect) => void
}

const HANDLES: readonly CropHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

const HANDLE_STYLE: Record<CropHandle, { left: string; top: string; cursor: string }> = {
  nw: { left: '0%', top: '0%', cursor: 'nwse-resize' },
  n: { left: '50%', top: '0%', cursor: 'ns-resize' },
  ne: { left: '100%', top: '0%', cursor: 'nesw-resize' },
  e: { left: '100%', top: '50%', cursor: 'ew-resize' },
  se: { left: '100%', top: '100%', cursor: 'nwse-resize' },
  s: { left: '50%', top: '100%', cursor: 'ns-resize' },
  sw: { left: '0%', top: '100%', cursor: 'nesw-resize' },
  w: { left: '0%', top: '50%', cursor: 'ew-resize' },
}

export function CropOverlay({ frame, viewport, canvas, aspectRatio, onFrameChange, onCommit }: CropOverlayProps): React.ReactNode {
  const dragRef = useRef<{ pointerId: number; handle: CropHandle; frame: CropRect } | null>(null)
  /** 拖动框体（移动整个裁切框）。 */
  const moveRef = useRef<{ pointerId: number; start: { x: number; y: number }; frame: CropRect } | null>(null)
  const latestFrameRef = useRef<CropRect>(frame)
  latestFrameRef.current = frame

  const toDocument = (event: ReactPointerEvent<HTMLElement>): { x: number; y: number } | undefined => {
    const viewportElement = event.currentTarget.closest<HTMLElement>('.canvasforge-canvas-viewport')
    if (!viewportElement) return undefined
    const bounds = viewportElement.getBoundingClientRect()
    return {
      x: (event.clientX - bounds.left - viewport.pan.x) / viewport.zoom,
      y: (event.clientY - bounds.top - viewport.pan.y) / viewport.zoom,
    }
  }

  const beginHandleDrag = (handle: CropHandle) => (event: ReactPointerEvent<HTMLSpanElement>): void => {
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { pointerId: event.pointerId, handle, frame: latestFrameRef.current }
  }

  const moveHandle = (event: ReactPointerEvent<HTMLSpanElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const point = toDocument(event)
    if (!point) return
    const next = resizeCropRect({ frame: drag.frame, handle: drag.handle, point, canvas, aspectRatio })
    latestFrameRef.current = next
    onFrameChange(next)
  }

  const endHandleDrag = (event: ReactPointerEvent<HTMLSpanElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    onCommit(latestFrameRef.current)
  }

  /*
   * 在框体内部按下就是"移动这个框"，由覆盖层自己接管。
   *
   * 之前框体不处理指针，落到画布上再由画布判断"按点在不在框内"：判断一旦失准
   * （坐标系或状态没同步），就会走成"重新画一个框"，用户看到的就是拖框时冒出
   * 一个橡皮筋选框。这里直接吃掉事件，不再依赖那次判断。
   */
  const beginMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement
    // 控制点有自己的处理逻辑，别抢。
    if (target.closest('[data-crop-handle]')) return
    if (event.button !== 0) return
    const point = toDocument(event)
    if (!point || !isPointInCropRect(point, latestFrameRef.current)) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    moveRef.current = { pointerId: event.pointerId, start: point, frame: latestFrameRef.current }
  }

  const moveFrame = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = moveRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const point = toDocument(event)
    if (!point) return
    const dx = point.x - drag.start.x
    const dy = point.y - drag.start.y
    const next = moveCropRect({ frame: drag.frame, delta: { x: dx, y: dy }, canvas })
    latestFrameRef.current = next
    onFrameChange(next)
  }

  const endMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = moveRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    moveRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    onCommit(latestFrameRef.current)
  }

  const left = viewport.pan.x + frame.x * viewport.zoom
  const top = viewport.pan.y + frame.y * viewport.zoom
  const width = Math.max(1, frame.width * viewport.zoom)
  const height = Math.max(1, frame.height * viewport.zoom)
  return (
    <div className="canvasforge-crop-overlay" data-canvasforge-region="crop-overlay" aria-hidden="true">
      <div
        className="canvasforge-crop-frame"
        onPointerDown={beginMove}
        onPointerMove={moveFrame}
        onPointerUp={endMove}
        onPointerCancel={endMove}
        style={{
          left,
          top,
          width,
          height,
          boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.5)',
        }}
      >
        <span className="canvasforge-crop-size" data-canvasforge-crop-size>
          {`${frame.width} × ${frame.height}`}
        </span>
        {HANDLES.map((handle) => {
          const style = HANDLE_STYLE[handle]
          return (
            <span
              key={handle}
              className={`canvasforge-crop-handle canvasforge-crop-handle-${handle}`}
              data-crop-handle={handle}
              style={{ left: style.left, top: style.top, cursor: style.cursor }}
              onPointerDown={beginHandleDrag(handle)}
              onPointerMove={moveHandle}
              onPointerUp={endHandleDrag}
              onPointerCancel={endHandleDrag}
            />
          )
        })}
      </div>
    </div>
  )
}
