import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { LocalWarpPoint } from '../../core/index.js'
import type { ViewportState } from '../../engine/types.js'
import type { TextureQuad } from '../../core/index.js'
import { documentToScreen, screenToDocument } from '../warp/warp-overlay-geometry.js'
import { createQuadMatrix, createTextureMatrix } from '../../core/index.js'
import type { TextureDraftDefinition } from '../../core/index.js'
import { createInverseMapper, drawTextureHomography, invertMatrix3 } from './texture-preview-draw.js'
import {
  planeCorners,
  planeRotationHandle,
  rotatePlaneToPointer,
  scalePlaneFromCorner,
  translatePlane,
} from './texture-plane-interaction.js'

/**
 * 贴图四角透视的拖拽叠层（TEX-01）。
 *
 * ## 与 Warp 叠层的差异
 *
 * Warp 是**任意数量**的网格控制点；贴图四角透视固定只有 4 个角，语义是"把纹理的四个角
 * 放到这四个位置"。因此这里单独实现，而不是复用 WarpOverlay —— 复用会引入
 * grid/columns/rows 等无关概念，反而更难理解。
 *
 * ## 交互纪律（与 Warp 一致）
 *
 * - 只在**命中手柄**时吞指针事件，否则让画布继续处理（选择/平移不受影响）；
 * - 拖动按"抓取偏移"跟手，控制点不会跳到指针中心；
 * - 只改草稿：由调用方 reducer 仲裁，非法几何（自交）被拒绝后不会写入。
 *
 * ## 测试钩子
 *
 * `data-canvasforge-region="texture-quad-overlay"`、`data-canvasforge-texture-corner="<name>"`。
 */

const CORNER_ORDER: readonly (keyof TextureQuad)[] = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft']

const HANDLE_RADIUS = 6
const HIT_RADIUS = 12

export interface TextureQuadOverlayProps {
  /**
   * 目标四边形（文档坐标）。
   *
   * `quad` 模式直接来自草稿；`plane` 模式由 `planeToQuad` 推导——
   * 这样两种模式共用同一套预览与手柄绘制，不会出现"只有某个模式有预览"的不一致。
   */
  readonly quad: TextureQuad
  readonly viewport: ViewportState
  /**
   * `plane` 模式下显示的手柄位置（模式标识）。缺省视为 `quad`。
   * plane 的四个"角"是推导出来的，拖动它们等价于改 offset/scale，因此这里**不提供手柄拖动**，
   * 只用于预览；拖动入口仍在属性栏的数值输入。
   */
  readonly mode?: 'plane' | 'quad' | 'mesh'
  /**
   * 完整定义（可选）。给出时按同一份几何**实时预览纹理**，
   * 让用户在调不透明度/混合模式时就能看到效果，而不必先点应用。
   */
  readonly definition?: TextureDraftDefinition | null
  /** 纹理图片（已解码）。 */
  readonly textureImage?: HTMLImageElement | null
  /**
   * **图层局部坐标 → 文档坐标**。
   *
   * 贴图的 quad/plane 坐标原点在**目标图层左上角**（与 Rust 合成一致，
   * Rust 用目标图像像素空间 0..width, 0..height），而叠层按**文档坐标**绘制。
   * 不做这层映射，纹理就会画在画布左上角而不是目标图层上。
   */
  readonly layerToDocument?: (point: LocalWarpPoint) => LocalWarpPoint
  /** 文档坐标 → 图层局部坐标（与 `layerToDocument` 互逆）。 */
  readonly documentToLayer?: (point: LocalWarpPoint) => LocalWarpPoint
  /** 选中/正在拖动的角。 */
  readonly activeCorner?: keyof TextureQuad | null
  /** 平面模式的拖拽入口（平移/缩放/旋转）。仅在 `mode='plane'` 时使用。 */
  readonly onChangePlane?: (patch: { offset?: LocalWarpPoint; scale?: LocalWarpPoint; rotation?: number }) => void
  readonly onSelectCorner?: (corner: keyof TextureQuad) => void
  readonly onMoveCorner?: (corner: keyof TextureQuad, position: LocalWarpPoint) => void
  /**
   * 整体平移四个角（quad 模式内部拖动）。
   *
   * 与 `onMoveCorner` 分开：整体平移要一次性更新四角，逐角落值会产生中间态自交。
   */
  readonly onMoveQuadAll?: (quad: TextureQuad) => void
  /** 拖动单个网格顶点（mesh 模式）。 */
  readonly onMoveMeshPoint?: (index: number, position: LocalWarpPoint) => void
  readonly onEndDrag?: (corner: keyof TextureQuad) => void
}

export function TextureQuadOverlay({
  quad,
  viewport,
  mode = 'quad',
  definition = null,
  textureImage = null,
  onChangePlane,
  layerToDocument,
  documentToLayer,
  activeCorner = null,
  onSelectCorner,
  onMoveCorner,
  onMoveQuadAll,
  onMoveMeshPoint,
  onEndDrag,
}: TextureQuadOverlayProps): React.ReactNode {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  /**
   * 四角拖拽状态。
   *
   * `offset` 是按下点到角点的差值（抓取偏移），用于"跟手"：
   * 不记录它的话，角点会跳到指针正下方，手感突兀。
   */
  const dragRef = useRef<{
    pointerId: number
    corner: keyof TextureQuad
    offset: LocalWarpPoint
    /** 按下时是否按住 Shift（精调 1/5）。按下即定，避免拖动中途抖动。 */
    precision?: boolean
  } | null>(null)
  /** 平面模式拖拽：平移 / 缩放（带角名）/ 旋转。 */
  /** mesh 模式拖动单个顶点。 */
  const meshDragRef = useRef<{ pointerId: number; index: number; offset: LocalWarpPoint } | null>(null)
  /** quad 模式整体平移（拖动四边形内部）。 */
  const quadTranslateRef = useRef<{
    pointerId: number
    start: LocalWarpPoint
    /** 按下瞬间的四角快照。必须基于它算绝对位移，否则每帧在已更新的 quad 上累加，位移会成倍放大。 */
    origin: TextureQuad
  } | null>(null)
  const planeDragRef = useRef<{
    pointerId: number
    kind: 'translate' | 'scale' | 'rotate'
    corner?: 'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft'
    start: LocalWarpPoint
    /**
     * 按下瞬间的 `plane.offset` 快照。
     *
     * 平移必须基于快照算**绝对**位置；若在每帧已更新的 offset 上再叠加总位移，
     * 位移会随帧数成倍放大（表现为"鼠标动一点，纹理飞很远"）。
     */
    originOffset?: LocalWarpPoint
  } | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const texture = textureImage

  /**
   * 屏幕点 → **图层局部坐标**（quad 所在空间）。
   *
   * 与 `handles` 的正向换算严格互逆；拖动时若不做这层换算，
   * 拖出的位置会被当成文档坐标写进 quad，导致每次拖动都偏移。
   */
  const screenToLayer = useCallback((point: LocalWarpPoint): LocalWarpPoint => {
    const documentPoint = screenToDocument(point, viewport)
    return documentToLayer ? documentToLayer(documentPoint) : documentPoint
  }, [viewport, documentToLayer])

  /**
   * 四角手柄的屏幕位置。
   *
   * quad 在**图层空间**，必须先经 `layerToDocument` 映射再转屏幕——
   * 与纹理预览、四边形轮廓使用完全相同的换算，三者才不会错位。
   * （此前漏了这层映射，手柄被画到画布左上角。）
   */
  const handles = useMemo(
    () => CORNER_ORDER.map((corner) => ({
      corner,
      screen: documentToScreen(layerToDocument ? layerToDocument(quad[corner]) : quad[corner], viewport),
    })),
    [quad, viewport, layerToDocument],
  )

  const redraw = useCallback((): void => {
    const canvas = canvasRef.current
    const host = hostRef.current
    if (!canvas || !host) return
    const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
    const width = host.clientWidth
    const height = host.clientHeight
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
    }
    const context = canvas.getContext('2d')
    if (!context) return
    context.setTransform(dpr, 0, 0, dpr, 0, 0)
    context.clearRect(0, 0, width, height)

    // 图层局部坐标 → 屏幕。平面与四角共用，保证轮廓/手柄/纹理三者一致。
    const toScreen = (point: LocalWarpPoint): LocalWarpPoint =>
      documentToScreen(layerToDocument ? layerToDocument(point) : point, viewport)

    // 纹理实时预览：用与 Rust 相同的单应几何，切成小块做仿射近似。
    if (definition && textureImage) {
      // 矩阵必须与 `corners` **同源**：两者都从传入的 `quad` 计算。
      // 早先矩阵取自 `definition.quad`，而 corners 取自 `quad` prop——
      // 拖动这些值若在某一帧不同步，纹理就会相对外框错位（表现为"纹理不跟随"）。
      const matrix = mode === 'quad' ? createQuadMatrix(quad) : createTextureMatrix(definition)
      const inverseMatrix = matrix ? invertMatrix3(matrix) : undefined
      if (inverseMatrix) {
        const inverse = createInverseMapper(inverseMatrix)
        const corners = CORNER_ORDER.map((corner) => toScreen(quad[corner])) as unknown as [
          LocalWarpPoint, LocalWarpPoint, LocalWarpPoint, LocalWarpPoint,
        ]
        drawTextureHomography({
          context,
          image: textureImage,
          corners,
          // 屏幕坐标 → 文档坐标 → 归一化纹理坐标。
          // 屏幕 → 文档 → **图层空间** → 归一化纹理坐标。
          // 中间这步图层空间换算必须与 corners 的正向映射互逆，否则纹理与边框错位。
          inverse: (x, y) => {
            const documentPoint = screenToDocument({ x, y }, viewport)
            const layerPoint = documentToLayer
              ? documentToLayer(documentPoint)
              : documentPoint
            return inverse(layerPoint.x, layerPoint.y)
          },
          opacity: definition.opacity,
          devicePixelRatio: typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1,
          // 明确传矩阵：细分点由它正投影，旋转/透视下纹理不会相对外框漂移。
          matrix: matrix ?? null,
          // 矩阵产出图层坐标，交回叠层转屏幕（与 corners 同一坐标系）。
          projectToScreen: toScreen,
        })
      }
    }

    // plane 模式的四边形只是预览边界，不画手柄：它的"角"是推导出来的，
    // 拖动它们并不对应任何可直接编辑的参数，画出来会让用户误以为能拖。
    if (mode === 'mesh') {
      // E7.2：网格模式。绘制每行/每列连线 + 可拖顶点。
      // 网格是曲面贴图的唯一正确表达，控制点密度决定能贴合多复杂的表面。
      const mesh = definition?.mesh
      if (!mesh) return
      const screenPoints = mesh.points.map((point) => toScreen(point))

      context.strokeStyle = 'rgba(75, 156, 255, 0.75)'
      context.lineWidth = 1
      context.beginPath()
      for (let row = 0; row < mesh.rows; row += 1) {
        for (let column = 0; column < mesh.columns; column += 1) {
          const index = row * mesh.columns + column
          const point = screenPoints[index]!
          if (column === 0) context.moveTo(point.x, point.y)
          else context.lineTo(point.x, point.y)
        }
      }
      for (let column = 0; column < mesh.columns; column += 1) {
        for (let row = 0; row < mesh.rows; row += 1) {
          const point = screenPoints[row * mesh.columns + column]!
          if (row === 0) context.moveTo(point.x, point.y)
          else context.lineTo(point.x, point.y)
        }
      }
      context.stroke()

      // 顶点：内部点小、边界点大，便于区分可拖范围。
      for (const point of screenPoints) {
        context.beginPath()
        context.arc(point.x, point.y, HANDLE_RADIUS - 2, 0, Math.PI * 2)
        context.fillStyle = '#ffffff'
        context.fill()
        context.strokeStyle = '#1a6dff'
        context.stroke()
      }
      return
    }

    if (mode === 'plane') {
      // 平面模式：轮廓 + 四角缩放柄 + 顶部旋转柄。
      // 此前这里直接 return，平面模式完全没有可直接操作的控件。
      const plane = definition?.plane
      const textureSize = definition?.textureSize
      if (!plane || !textureSize) return
      const corners = planeCorners(plane, textureSize.width, textureSize.height)
      const screenCorners = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft']
        .map((corner) => toScreen(corners[corner as keyof typeof corners]))
      context.strokeStyle = 'rgba(75, 156, 255, 0.9)'
      context.lineWidth = 1.5
      context.beginPath()
      screenCorners.forEach((point, index) => {
        if (index === 0) context.moveTo(point.x, point.y)
        else context.lineTo(point.x, point.y)
      })
      context.closePath()
      context.stroke()

      // 旋转柄：从顶边中点画一条短线到柄。
      const rotationHandle = toScreen(planeRotationHandle(plane, textureSize.width, textureSize.height, 24 / (viewport.zoom || 1)))
      const topMid = { x: (screenCorners[0]!.x + screenCorners[1]!.x) / 2, y: (screenCorners[0]!.y + screenCorners[1]!.y) / 2 }
      context.beginPath()
      context.moveTo(topMid.x, topMid.y)
      context.lineTo(rotationHandle.x, rotationHandle.y)
      context.stroke()
      context.beginPath()
      context.arc(rotationHandle.x, rotationHandle.y, HANDLE_RADIUS, 0, Math.PI * 2)
      context.fillStyle = '#7ee787'
      context.fill()
      context.strokeStyle = '#1a6dff'
      context.stroke()

      // 四角缩放柄。
      for (const point of screenCorners) {
        context.beginPath()
        context.arc(point.x, point.y, HANDLE_RADIUS, 0, Math.PI * 2)
        context.fillStyle = '#ffffff'
        context.fill()
        context.strokeStyle = '#1a6dff'
        context.stroke()
      }
      return
    }

    // 四边形轮廓（按声明顺序闭合）。
    context.strokeStyle = 'rgba(75, 156, 255, 0.9)'
    context.lineWidth = 1.5
    context.beginPath()
    handles.forEach((handle, index) => {
      if (index === 0) context.moveTo(handle.screen.x, handle.screen.y)
      else context.lineTo(handle.screen.x, handle.screen.y)
    })
    context.closePath()
    context.stroke()

    // 四角手柄。
    for (const handle of handles) {
      const isActive = handle.corner === (dragging ?? activeCorner)
      context.beginPath()
      context.arc(handle.screen.x, handle.screen.y, isActive ? HANDLE_RADIUS + 2 : HANDLE_RADIUS, 0, Math.PI * 2)
      context.fillStyle = isActive ? '#ffd166' : '#ffffff'
      context.fill()
      context.lineWidth = 1.5
      context.strokeStyle = '#1a6dff'
      context.stroke()
    }
  }, [activeCorner, dragging, handles, definition, textureImage, quad, viewport, mode])

  /**
   * 重绘调度：**用 rAF 合并同一帧内的多次请求**。
   *
   * 拖拽时 `quad` 每次 pointermove 都会变，而指针事件频率（可达 120–240Hz）
   * 远高于屏幕刷新率；若每次都同步重绘，会积压出明显卡顿。
   * 合并后每帧最多绘制一次，多余的请求被丢弃（画最后一次的状态即可）。
   */
  const frameRef = useRef<number | null>(null)
  const scheduleRedraw = useCallback((): void => {
    if (frameRef.current !== null) return
    if (typeof requestAnimationFrame === 'undefined') {
      redraw()
      return
    }
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null
      redraw()
    })
  }, [redraw])

  useEffect(() => {
    scheduleRedraw()
    const host = hostRef.current
    if (!host || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => scheduleRedraw())
    observer.observe(host)
    return () => observer.disconnect()
  }, [scheduleRedraw])

  // 卸载时取消尚未执行的帧，避免对已卸载的 canvas 绘制。
  useEffect(() => () => {
    if (frameRef.current !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(frameRef.current)
      frameRef.current = null
    }
  }, [])

  const localPoint = (event: React.PointerEvent<HTMLDivElement>): LocalWarpPoint => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  const pick = (screen: LocalWarpPoint): (typeof handles)[number] | undefined => {
    let best: (typeof handles)[number] | undefined
    let bestDistance = Infinity
    for (const handle of handles) {
      const dx = handle.screen.x - screen.x
      const dy = handle.screen.y - screen.y
      const distance = Math.hypot(dx, dy)
      if (distance > HIT_RADIUS || distance >= bestDistance) continue
      best = handle
      bestDistance = distance
    }
    return best
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    const screen = localPoint(event)

    // 网格模式：命中任意顶点即拖动它。
    if (mode === 'mesh' && definition?.mesh && onMoveMeshPoint) {
      const mesh = definition.mesh
      const screenPoints = mesh.points.map((point) =>
        documentToScreen(layerToDocument ? layerToDocument(point) : point, viewport))
      let bestIndex = -1
      let bestDistance = Infinity
      for (let index = 0; index < screenPoints.length; index += 1) {
        const point = screenPoints[index]!
        const distance = Math.hypot(point.x - screen.x, point.y - screen.y)
        if (distance <= HIT_RADIUS && distance < bestDistance) {
          bestIndex = index
          bestDistance = distance
        }
      }
      if (bestIndex < 0) return
      event.preventDefault()
      event.stopPropagation()
      const layerPoint = screenToLayer(screen)
      meshDragRef.current = {
        pointerId: event.pointerId,
        index: bestIndex,
        offset: {
          x: layerPoint.x - mesh.points[bestIndex]!.x,
          y: layerPoint.y - mesh.points[bestIndex]!.y,
        },
      }
      setDragging(`mesh:${bestIndex}`)
      try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* 竞态忽略 */ }
      return
    }

    // 平面模式：优先命中旋转柄 → 四角 → 内部平移。
    if (mode === 'plane' && definition?.plane && definition.textureSize && onChangePlane) {
      const plane = definition.plane
      const size = definition.textureSize
      const toScreenPoint = (point: LocalWarpPoint): LocalWarpPoint =>
        documentToScreen(layerToDocument ? layerToDocument(point) : point, viewport)
      const within = (target: LocalWarpPoint): boolean =>
        Math.hypot(target.x - screen.x, target.y - screen.y) <= HIT_RADIUS

      const rotationTarget = toScreenPoint(planeRotationHandle(plane, size.width, size.height, 24 / (viewport.zoom || 1)))
      const corners = planeCorners(plane, size.width, size.height)
      const cornerNames = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'] as const

      let kind: 'translate' | 'scale' | 'rotate' | undefined
      let corner: typeof cornerNames[number] | undefined
      if (within(rotationTarget)) {
        kind = 'rotate'
      } else {
        for (const name of cornerNames) {
          if (within(toScreenPoint(corners[name]))) { kind = 'scale'; corner = name; break }
        }
      }
      if (!kind) {
        // 命中四边形内部 ⇒ 平移。
        const inside = pointInQuad(screen, cornerNames.map((name) => toScreenPoint(corners[name])) as unknown as [LocalWarpPoint, LocalWarpPoint, LocalWarpPoint, LocalWarpPoint])
        if (!inside) return
        kind = 'translate'
      }

      event.preventDefault()
      event.stopPropagation()
      planeDragRef.current = {
        pointerId: event.pointerId,
        kind,
        ...(corner ? { corner } : {}),
        start: screenToLayer(screen),
        originOffset: { ...plane.offset },
      }
      setDragging(kind === 'scale' && corner ? corner : kind === 'rotate' ? 'rotation' : 'translate')
      try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* 竞态忽略 */ }
      return
    }

    const handle = pick(screen)
    if (!handle) {
      // quad 模式下在四边形**内部**拖动 ⇒ 整体平移四个角。
      //
      // 早先这里直接 return，事件漏给画布，于是拖动变成了移动整个图层——
      // 用户看到的是"纹理/控制框乱跑"。命中内部时必须由本叠层接管。
      if (mode === 'quad' && onMoveQuadAll) {
        // 复用 handles 的屏幕坐标（与轮廓/手柄同一换算），再按 CORNER_ORDER 排列。
        const byCorner = new Map(handles.map((entry) => [entry.corner, entry.screen]))
        const quadCorners = CORNER_ORDER.map((corner) => byCorner.get(corner)!) as unknown as [
          LocalWarpPoint, LocalWarpPoint, LocalWarpPoint, LocalWarpPoint,
        ]
        if (!pointInQuad(screen, quadCorners)) return
        event.preventDefault()
        event.stopPropagation()
        quadTranslateRef.current = {
          pointerId: event.pointerId,
          start: screenToLayer(screen),
          origin: { ...quad },
        }
        setDragging('translate')
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* 竞态忽略 */ }
      }
      return
    }
    // 命中才吞事件：未命中时画布继续处理自己的指针逻辑。
    event.preventDefault()
    event.stopPropagation()
    const layerPoint = screenToLayer(screen)
    dragRef.current = {
      pointerId: event.pointerId,
      corner: handle.corner,
      offset: {
        x: layerPoint.x - quad[handle.corner].x,
        y: layerPoint.y - quad[handle.corner].y,
      },
      precision: event.shiftKey,
    }
    setDragging(handle.corner)
    onSelectCorner?.(handle.corner)
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 指针已失效（pointercancel 竞态）：拖拽退化为元素内事件，不影响草稿。
    }
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const meshDrag = meshDragRef.current
    if (meshDrag && meshDrag.pointerId === event.pointerId) {
      event.stopPropagation()
      const layerPoint = screenToLayer(localPoint(event))
      onMoveMeshPoint?.(meshDrag.index, {
        x: layerPoint.x - meshDrag.offset.x,
        y: layerPoint.y - meshDrag.offset.y,
      })
      return
    }

    const quadDrag = quadTranslateRef.current
    if (quadDrag && quadDrag.pointerId === event.pointerId) {
      event.stopPropagation()
      if (!onMoveQuadAll) return
      // 一次性平移四角：逐角落值会经过自交中间态，被校验拒绝后表现为"拖不动"。
      const pointer = screenToLayer(localPoint(event))
      // 相对**按下瞬间**的快照计算绝对位移。
      // 若基于当前 `quad` 累加，每帧都会把上一帧的位移再叠加一次，位移呈倍数放大。
      const dx = pointer.x - quadDrag.start.x
      const dy = pointer.y - quadDrag.start.y
      const origin = quadDrag.origin
      onMoveQuadAll({
        topLeft: { x: origin.topLeft.x + dx, y: origin.topLeft.y + dy },
        topRight: { x: origin.topRight.x + dx, y: origin.topRight.y + dy },
        bottomRight: { x: origin.bottomRight.x + dx, y: origin.bottomRight.y + dy },
        bottomLeft: { x: origin.bottomLeft.x + dx, y: origin.bottomLeft.y + dy },
      })
      return
    }

    const planeDrag = planeDragRef.current
    if (planeDrag && planeDrag.pointerId === event.pointerId) {
      event.stopPropagation()
      if (!definition?.plane || !definition.textureSize || !onChangePlane) return
      const pointer = screenToLayer(localPoint(event))
      if (planeDrag.kind === 'translate') {
        // 相对按下瞬间的快照计算绝对偏移，避免逐帧累加放大。
        const origin = planeDrag.originOffset ?? definition.plane.offset
        onChangePlane({
          offset: {
            x: origin.x + (pointer.x - planeDrag.start.x),
            y: origin.y + (pointer.y - planeDrag.start.y),
          },
        })
      } else if (planeDrag.kind === 'scale' && planeDrag.corner) {
        const next = scalePlaneFromCorner({
          plane: definition.plane,
          textureSize: definition.textureSize,
          corner: planeDrag.corner,
          pointer,
        })
        onChangePlane({ scale: next.scale, offset: next.offset })
      } else if (planeDrag.kind === 'rotate') {
        const next = rotatePlaneToPointer({ plane: definition.plane, textureSize: definition.textureSize, pointer })
        onChangePlane({ rotation: next.rotation })
      }
      return
    }

    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.stopPropagation()
    const layerPoint = screenToLayer(localPoint(event))
    // Shift = 精调：把移动量按 1/5 收敛，便于在小图层上做像素级对齐。
    // 默认保持 1:1 跟手（`layerPoint` 已经把视图缩放换算掉了），不做隐藏的降速。
    const precision = drag.precision || event.shiftKey ? 0.2 : 1
    const targetX = layerPoint.x - drag.offset.x
    const targetY = layerPoint.y - drag.offset.y
    const baseX = quad[drag.corner].x
    const baseY = quad[drag.corner].y
    onMoveCorner?.(drag.corner, {
      x: precision === 1 ? targetX : baseX + (targetX - baseX) * precision,
      y: precision === 1 ? targetY : baseY + (targetY - baseY) * precision,
    })
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    const meshDrag = meshDragRef.current
    if (meshDrag && meshDrag.pointerId === event.pointerId) {
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
      } catch { /* 释放失败不影响草稿 */ }
      meshDragRef.current = null
      setDragging(null)
      return
    }

    const quadDrag = quadTranslateRef.current
    if (quadDrag && quadDrag.pointerId === event.pointerId) {
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
      } catch { /* 释放失败不影响草稿 */ }
      quadTranslateRef.current = null
      setDragging(null)
      return
    }

    const planeDrag = planeDragRef.current
    if (planeDrag && planeDrag.pointerId === event.pointerId) {
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
      } catch { /* 释放失败不影响草稿 */ }
      planeDragRef.current = null
      setDragging(null)
      return
    }

    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // 释放失败不影响草稿状态。
    }
    dragRef.current = null
    setDragging(null)
    onEndDrag?.(drag.corner)
  }

  return (
    <div
      ref={hostRef}
      className="canvasforge-warp-overlay"
      data-canvasforge-region="texture-quad-overlay"
      data-canvasforge-texture-active-corner={dragging ?? activeCorner ?? ''}
      // 供测试与排障读取当前四角（图层空间）。拖动过程中quad会变化，
      // 没有这个属性时只能靠截图比对，定位问题成本很高。
      data-canvasforge-texture-quad={JSON.stringify({
        tl: { x: Math.round(quad.topLeft.x), y: Math.round(quad.topLeft.y) },
        tr: { x: Math.round(quad.topRight.x), y: Math.round(quad.topRight.y) },
        br: { x: Math.round(quad.bottomRight.x), y: Math.round(quad.bottomRight.y) },
        bl: { x: Math.round(quad.bottomLeft.x), y: Math.round(quad.bottomLeft.y) },
      })}
      data-canvasforge-texture-overlay-mode={mode}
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

/** 供测试/文档使用：四角的声明顺序。 */
export const TEXTURE_QUAD_CORNERS = CORNER_ORDER

/** 点是否在四边形内（凸四边形；跨立测试逐边判断）。 */
function pointInQuad(
  point: LocalWarpPoint,
  quad: [LocalWarpPoint, LocalWarpPoint, LocalWarpPoint, LocalWarpPoint],
): boolean {
  let positive = 0
  let negative = 0
  for (let index = 0; index < 4; index += 1) {
    const a = quad[index]!
    const b = quad[(index + 1) % 4]!
    const cross = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x)
    if (cross > 1e-6) positive += 1
    else if (cross < -1e-6) negative += 1
  }
  return positive === 4 || negative === 4
}
