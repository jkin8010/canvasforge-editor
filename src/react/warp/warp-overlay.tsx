import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { LocalWarpDefinition, LocalWarpPoint } from '../../core/index.js'
import type { ViewportState } from '../../engine/types.js'
import {
  WARP_HANDLE_HIT_RADIUS,
  WARP_HANDLE_RADIUS,
  documentToScreen,
  pickWarpControl,
  screenToDocument,
  warpControlHandles,
  warpScreenPolylines,
  type WarpControlHandle,
} from './warp-overlay-geometry.js'
import { drawWarpedImage } from './warp-preview-draw.js'

/**
 * Warp 网格叠层（WARP-02）。
 *
 * 渲染纪律与选区覆盖层一致：
 * - **DOM canvas**，不改引擎契约、不触发整屏 forceRender；
 * - 几何一律走 `warp-overlay-geometry` 的纯函数（可单测），这里只做绘制与指针事件；
 * - 拖拽期间**只改草稿**：`onMoveControlPoint` 由上层 reducer 接住，不写 History、不写图层 transform；
 * - 指针事件在叠层内自处理并在 `pointerdown` 时阻止冒泡，避免 Leafer 同时移动图层。
 *
 * 测试钩子：`data-canvasforge-region="warp-overlay"`、`data-canvasforge-warp-handle="<id>"`、
 * `data-canvasforge-warp-active`、`data-canvasforge-warp-revision`，供 Playwright 精确定位。
 */
export function WarpOverlay({
  definition,
  viewport,
  activeHandleId,
  sourceImage = null,
  layerToDocument,
  onSelectControl,
  onMoveControl,
  onEndDrag,
}: {
  definition: LocalWarpDefinition
  viewport: ViewportState
  /** 当前被拖动/选中的控制点 ID。 */
  activeHandleId?: string | null
  /**
   * 源图（已解码）。给出时在网格叠层下方**实时绘制变形后的像素**，
   * 让拖控制点能直接看到图片扭曲，而不是只有网格线在动。
   */
  readonly sourceImage?: HTMLImageElement | null
  /** 图层局部坐标 → 文档坐标（空间为 `document-selection` 时通常为恒等）。 */
  readonly layerToDocument?: (point: LocalWarpPoint) => LocalWarpPoint
  onSelectControl?(handle: WarpControlHandle): void
  /** 拖动中持续回调（文档像素坐标视口的屏幕坐标）。 */
  onMoveControl?(handle: WarpControlHandle, next: LocalWarpPoint): void
  onEndDrag?(handle: WarpControlHandle): void
}): React.ReactNode {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<{ pointerId: number; handle: WarpControlHandle; offset: LocalWarpPoint } | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 1, height: 1 })

  // 网格与手柄必须与像素预览用**同一个**图层→文档映射，否则三者会互相错位。
  const project = layerToDocument ?? ((point: LocalWarpPoint) => point)
  const handles = useMemo(
    () => warpControlHandles(definition, viewport, project),
    [definition, viewport, project],
  )
  const polylines = useMemo(
    () => warpScreenPolylines(definition, viewport, project),
    [definition, viewport, project],
  )

  // 叠层尺寸跟随宿主（视口）变化，而不是固定取窗口大小。
  useEffect(() => {
    const host = hostRef.current
    if (!host || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      setSize({ width: host.clientWidth, height: host.clientHeight })
    })
    observer.observe(host)
    setSize({ width: host.clientWidth, height: host.clientHeight })
    return () => observer.disconnect()
  }, [])

  const redraw = useCallback((): void => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
    // 只有**画布分辨率**乘 DPR；几何仍是 CSS px（与视口规则一致）。
    // 仅在尺寸**真正变化**时设置：给 canvas.width 赋值会清空整个画布，
    // 频繁重绘时若误判会不断清掉已绘制内容。
    const nextWidth = Math.round(size.width * dpr)
    const nextHeight = Math.round(size.height * dpr)
    if (canvas.width !== nextWidth || canvas.height !== nextHeight) {
      canvas.width = nextWidth
      canvas.height = nextHeight
    }
    const context = canvas.getContext('2d')
    if (!context) return
    context.setTransform(dpr, 0, 0, dpr, 0, 0)
    context.clearRect(0, 0, size.width, size.height)

    // 变形后的像素预览（在网格线下方）。
    // 没有源图时退化为"只画网格"，与旧行为一致。
    if (sourceImage) {
      drawWarpedImage({
        context,
        image: sourceImage,
        definition,
        toScreen: (point) => documentToScreen(project(point), viewport),
        // 叠层 canvas 按 DPR 放大，仿射变换需自行补偿（setTransform 会覆盖 dpr）。
        devicePixelRatio: typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1,
      })
    }

    // 网格线。
    context.strokeStyle = 'rgba(75, 156, 255, 0.85)'
    context.lineWidth = 1
    context.beginPath()
    for (const line of [...polylines.horizontal, ...polylines.vertical]) {
      if (line.length === 0) continue
      context.moveTo(line[0]!.x, line[0]!.y)
      for (const point of line.slice(1)) context.lineTo(point.x, point.y)
    }
    context.stroke()

    // 控制点。
    for (const handle of handles) {
      const isActive = handle.id === dragging || handle.id === activeHandleId
      context.beginPath()
      context.arc(handle.screen.x, handle.screen.y, isActive ? WARP_HANDLE_RADIUS + 1.5 : WARP_HANDLE_RADIUS, 0, Math.PI * 2)
      context.fillStyle = isActive ? '#ffd166' : '#ffffff'
      context.fill()
      context.lineWidth = 1.5
      context.strokeStyle = '#1a6dff'
      context.stroke()
    }
    // `sourceImage` / `definition` 必须在内：源图是**异步加载**的，
    // 加载完成时若不在依赖里，就不会重绘，预览始终是空的。
  }, [activeHandleId, dragging, handles, polylines, size.width, size.height, sourceImage, definition, viewport, project])

  useEffect(() => { redraw() }, [redraw])

  const localPoint = (event: React.PointerEvent<HTMLDivElement>): LocalWarpPoint => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    const screen = localPoint(event)
    const handle = pickWarpControl(handles, screen, WARP_HANDLE_HIT_RADIUS)
    if (!handle) return
    // 命中控制点才吞事件：未命中时让画布继续处理（选择/移动/平移工具不受影响）。
    event.preventDefault()
    event.stopPropagation()
    const documentPoint = screenToDocument(screen, viewport)
    dragRef.current = {
      pointerId: event.pointerId,
      handle,
      // 记录抓取偏移：拖动时保持"抓住的那个点"跟手，控制点不会跳到指针中心。
      offset: { x: documentPoint.x - handle.position.x, y: documentPoint.y - handle.position.y },
    }
    setDragging(handle.id)
    onSelectControl?.(handle)
    // 指针捕获是增强项：不可用时（老浏览器/测试环境）退化为普通的元素内事件，
    // 拖拽仍然工作，只是指针移出叠层后会中断。不能因为 API 缺失就抛错。
    capturePointer(event.currentTarget, event.pointerId)
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.stopPropagation()
    const documentPoint = screenToDocument(localPoint(event), viewport)
    onMoveControl?.(drag.handle, {
      x: documentPoint.x - drag.offset.x,
      y: documentPoint.y - drag.offset.y,
    })
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    releasePointer(event.currentTarget, event.pointerId)
    dragRef.current = null
    setDragging(null)
    onEndDrag?.(drag.handle)
  }

  return (
    <div
      ref={hostRef}
      className="canvasforge-warp-overlay"
      data-canvasforge-region="warp-overlay"
      data-canvasforge-warp-active={dragging ?? activeHandleId ?? ''}
      data-canvasforge-warp-revision={definition.warpRevision}
      data-canvasforge-warp-columns={definition.columns}
      data-canvasforge-warp-rows={definition.rows}
      style={{ position: 'absolute', inset: 0 }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} aria-hidden="true" />
    </div>
  )
}

/** 安全的指针捕获（详见 `handlePointerDown` 的注释）。 */
function capturePointer(element: Element, pointerId: number): void {
  if (typeof element.setPointerCapture !== 'function') return
  try {
    element.setPointerCapture(pointerId)
  } catch {
    // 指针已经失效（pointercancel 竞态）时浏览器会抛错，忽略即可。
  }
}

function releasePointer(element: Element, pointerId: number): void {
  if (typeof element.hasPointerCapture !== 'function' || typeof element.releasePointerCapture !== 'function') return
  try {
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId)
  } catch {
    // 同上：释放失败不影响草稿状态。
  }
}

/** 供属性栏显示的精确坐标（像素，保留一位小数便于人工读数）。 */
export function formatWarpCoordinate(point: LocalWarpPoint): { readonly x: string; readonly y: string } {
  return { x: point.x.toFixed(1), y: point.y.toFixed(1) }
}

/** 屏幕坐标 → 文档坐标的转发导出，便于调用方与叠层共用同一换算。 */
export { documentToScreen, screenToDocument }