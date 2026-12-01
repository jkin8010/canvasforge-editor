import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'

import type { EditorSessionValue } from '../session/types.js'
import type { EditorDocument } from '../../core/index.js'
import { constrainTransform } from '../../core/document/index.js'
import type { Point, ViewportState } from '../../engine/types.js'
import {
  documentToScreen,
  fitDocument,
  isFiniteViewport,
  screenToDocument,
  zoomAtPoint,
} from './canvas-navigation.js'
import { BackdropCheckerboard } from './backdrop-checkerboard.js'
import { BackdropCustom } from './backdrop-custom.js'
import { SelectionRefineOverlay } from '../selection/selection-refine-overlay.js'
import { MainMaskBrushOverlay } from './main-mask-brush-overlay.js'
import { WarpOverlay } from '../warp/warp-overlay.js'
import { TextureQuadOverlay } from '../texture/texture-quad-overlay.js'
import { planeToQuad } from '../texture/texture-session.js'
import { TexturePicker } from '../texture/texture-picker.js'
import { documentToLayerFor, layerToDocumentFor } from '../warp/layer-coordinates.js'
import { applyBackgroundPreview, isTransparentBackdrop } from '../../engine/background-preview.js'
import { sampleDocumentColor } from '../plugins/builtin/eyedropper-sample.js'
import { SelectionCoverageOverlay } from '../selection/selection-coverage-overlay.js'
import type { SelectionWandProgress } from '../selection/use-selection-draft.js'
import { SelectionAnts } from '../selection/selection-ants.js'
import { SELECTION_BOUNDARY_COVERAGE_THRESHOLD, coverageDocumentRect, coveragePixelBounds } from '../selection/selection-overlay-geometry.js'
import { DOCUMENT_SCOPE_LAYER_ID } from '../selection/selection-marquee.js'
import { useSelectionDraft } from '../selection/use-selection-draft.js'
import { CropOverlay } from '../crop/crop-overlay.js'
import { TrimOverlay } from '../crop/trim-overlay.js'
import { ApngCanvasPlayer } from './apng-canvas-player.js'
import { pruneApngPlayback } from '../apng/apng-playback.js'
import { readTrim } from '../crop/trim-document.js'
import { clampCropPoint, constrainCropDrawToAspect, isPointInCropRect, moveCropRect, normalizeCropRect, type CropRect } from '../crop/crop-document.js'
import { createMarqueeDocumentRect, type DocumentRect } from '../selection/selection-marquee.js'
import { setLassoDraftKeyboardActive } from '../selection/selection-lasso-keyboard.js'
import { dispatchGradientDragRequest, getGradientDragArm, setGradientDragArm, subscribeGradientDrag, type GradientDragArm } from '../fill/gradient-drag.js'
import {
  appendFreehandPoint,
  appendPolygonPoint,
  canCloseLasso,
  finishFreehandLasso,
  isNearLassoStart,
  type LassoPoint,
} from '../selection/selection-lasso.js'
import { Guides } from './guides.js'
import { Rulers } from './rulers.js'
import { RULER_INSETS } from './ruler-insets.js'
import { useEditor } from '../editor/editor-context.js'
import { FILL_TOOL_ID } from '../plugins/builtin/fill-tool.js'
import { PEN_TOOL_ID } from '../plugins/builtin/pen-tool.js'
import { POINTER_TOOL_ID } from '../plugins/builtin/pointer-tool.js'
import { PLACEHOLDER_TOOL_ID } from './placeholder-contributions.js'

/**
 * 能在画布上直接操作对象的工具。
 *
 * 只有这三个：选中/指针（默认选择与选区内搬像素）、移动（平移画布）。
 * 其余工具（选区、裁切、取色、油漆桶、蒙版画笔、图形绘制、钢笔……）都用拖拽
 * 完成自己的工作，期间不允许图层被拖动——否则一次拖拽会同时"画框"和"搬图"。
 *
 * 注意 `canvasforge.placeholder.pointer` 才是工具栏里那个"指针"，`POINTER_TOOL_ID`
 * 是选区内搬像素的指针工具，两者都要算进来。
 */
const OBJECT_TOOL_IDS: ReadonlySet<string | null> = new Set<string | null>([null, PLACEHOLDER_TOOL_ID, POINTER_TOOL_ID, MOVE_TOOL_ID, 'canvasforge.builtin.text'])
import { MOVE_TOOL_ID } from '../plugins/builtin/move-tool.js'
import { maskCanvasFromCoverage, renderSelectionMask } from '../selection/selection-mask-canvas.js'
import { buildMovedSelectionAsset, buildSelectionMovePreviews } from './selection-move.js'
import { buildPathData, parsePathPoints, pointsBounds } from '../path/path-points.js'
import { buildPathDataFromNodes, defaultNodeHandles, insertNodeAt, nodesBounds, parsePathNodes, removeNodeAt, type PathNode } from '../path/path-nodes.js'
import { readableStrokeColor } from '../path/readable-color.js'
import { getPenState, setWorkPath, subscribePenState } from '../path/pen-state.js'
import { buildSolidFillPatches, resolveFillTarget } from '../fill/fill-target.js'
import { getFillColors } from '../fill/fill-colors.js'
import { createShapeFillPatches, createStripePatternDataUrl, gradientPaint, patternPaint, solidPaint, UPLOADED_PATTERN_ASSET_ID } from '../fill/fill-shape.js'
import { LayerActionsMenu } from '../plugins/builtin/layer-actions-menu.js'
import { AssetResolver } from '../../core/index.js'
import { createProcessorAssetPatches } from '../../processor/index.js'
import { useI18n } from '../../i18n/index.js'
import { ProcessorBoundaryError } from '../../processor/error-codes.js'
import { ProcessorErrorNotice, processorErrorNotice, type ProcessorErrorNoticeState } from '../components/processor-error-notice.js'

interface CanvasViewportProps {
  session: EditorSessionValue
  document: EditorDocument
  initialViewport?: ViewportState
  onViewportChange?(viewport: ViewportState): void
  /**
   * 画布右键菜单的裁剪配置。
   *
   * 与图层面板共用同一份白名单：同一个图层操作在两处的菜单不该长得不一样。
   */
  layerMenu?: import('../plugins/builtin/layer-actions-menu.js').LayerActionsMenuConfig
  children?: ReactNode
}

/** 形状工具 id → Leafer 绘制工具。集中一处，新增形状只改这张表。 */
const DRAWING_TOOL_BY_ID: Record<string, 'rectangle' | 'ellipse' | 'triangle' | 'line' | 'polygon'> = {
  'canvasforge.builtin.rectangle': 'rectangle',
  'canvasforge.builtin.ellipse': 'ellipse',
  'canvasforge.builtin.triangle': 'triangle',
  'canvasforge.builtin.line': 'line',
  'canvasforge.builtin.polygon': 'polygon',
}

export function CanvasViewport({
  session,
  document,
  initialViewport,
  onViewportChange,
  layerMenu,
}: CanvasViewportProps): React.ReactNode {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const observerRef = useRef<ResizeObserver | null>(null)
  const [viewport, setViewportState] = useState<ViewportState>(
    initialViewport ?? { zoom: 1, pan: { x: 0, y: 0 } },
  )
  const viewportRef = useRef(viewport)
  viewportRef.current = viewport
  const didInitialFitRef = useRef(initialViewport !== undefined)
  const initialViewportAppliedRef = useRef(false)
  /** 选区指针拖拽：起点与当前偏移（文档坐标）。 */
  /** 已累积的对象选择提示点（Shift+点击追加）。 */
  const objectPointsRef = useRef<readonly Point[]>([])
  const selectionMoveRef = useRef<{ layerId: string; mode: 'outline' | 'pixels'; start: Point; offset: Point } | null>(null)
  const moveCountRef = useRef(0)
  /** 拖动选区轮廓时直接位移现有 ants（松手才更新 coverage）。 */
  const selectionAntsRef = useRef<HTMLElement | null>(null)
  const [selectionPreview, setSelectionPreview] = useState<{ base: string; content: string } | null>(null)
  const [previewMoving, setPreviewMoving] = useState(false)
  const selectionContentRef = useRef<HTMLImageElement | null>(null)
  /*
   * 选区掩膜的解码结果（文档像素空间）。
   *
   * 命中判断必须在 pointerdown 里同步完成——异步拿到掩膜时手势已经结束，
   * 而合成事件对象不宜跨 await 使用。所以选区变化时就预先解码一次。
   */
  const selectionMaskRef = useRef<{ key: string; width: number; height: number; data: Uint8ClampedArray } | null>(null)
  const spacePanRef = useRef(false)
  const brushRef = useRef<{ pointerId: number; layerId: string; target: 'normal' | 'mask'; strokes: Array<{ x: number; y: number; radius: number; opacity: number; hardness: number; pressure?: number }> } | null>(null)
  const sessionStatusRef = useRef(session.status)
  sessionStatusRef.current = session.status
  const { t } = useI18n()
  const { selection, setSelection, pixelSelection, setPixelSelection, activeToolId, applyPatches, processor, maskBrushSettings, drawingStyle, getCurrentDocument, selectionDraft, marqueeShape, selectionMode, editTarget, wandOptions, objectSelection, objectSelectionActions, backgroundPreviewOptions, selectionRefineSession, cropFrame, setCropFrame, cropAspectRatio, trimEditing, backgroundPreview, confirmedSelection, translateSelection, setDrawingStyle, warpSession, warpControlId, setWarpControlId, dispatchWarp, warpSourceImage, textureSession, texturePreviewImage, dispatchTexture, texturePickerOpen, openTexturePicker, closeTexturePicker, applyTexturePickerSelection } = useEditor()

  // WARP-02：网格坐标是**图层局部**（源资产像素），叠层按文档坐标绘制，
  // 必须经图层变换映射，否则网格与变形预览会错位到文档原点。
  const warpLayerToDocument = useMemo(
    () => layerToDocumentFor(document, warpSession.draft?.layerId ?? undefined),
    [document, warpSession.draft?.layerId],
  )
  // TEX-01：贴图 quad/plane 同样在**图层空间**（与 Rust 的目标像素空间一致），
  // 预览必须双向换算，否则纹理画在画布左上角而不是目标图层上。
  const textureLayerId = textureSession.draft?.layerId
  const textureLayerToDocument = useMemo(
    () => layerToDocumentFor(document, textureLayerId),
    [document, textureLayerId],
  )
  const textureDocumentToLayer = useMemo(
    () => documentToLayerFor(document, textureLayerId),
    [document, textureLayerId],
  )
  // Marquee 拖拽（CUT-02）：交互态只在本组件内；预览走 Selection Draft（不入栈）。
  const selectionDraftController = useSelectionDraft()
  const marqueeDragRef = useRef<{ pointerId: number; start: Point } | null>(null)
  // CUT-07：裁切拖框起点（文档坐标）。
  const cropDragRef = useRef<{ pointerId: number; mode: 'draw' | 'move'; start: Point; frame?: CropRect } | null>(null)
  // CUT-03 套索：矢量草稿（**文档坐标**，与缩放无关）。闭合前只画虚线边预览，不产生覆盖度。
  const selectionModeRef = useRef(selectionMode)
  selectionModeRef.current = selectionMode
  const objectSelectionRef = useRef(objectSelection)
  objectSelectionRef.current = objectSelection
  /** CUT-05：object 模式的框选拖拽起点（point 模式在 pointerdown 即调用 Provider）。 */
  const objectDragRef = useRef<{ pointerId: number; start: { x: number; y: number } } | null>(null)
  const [lassoDraft, setLassoDraft] = useState<{ readonly points: readonly LassoPoint[]; readonly hover: LassoPoint | null } | null>(null)
  const lassoDraftRef = useRef<{ points: readonly LassoPoint[]; hover: LassoPoint | null } | null>(null)
  lassoDraftRef.current = lassoDraft
  const lassoPointerRef = useRef<{ pointerId: number } | null>(null)
  const lassoFrameRef = useRef<number | null>(null)
  const [gradientArm, setGradientArmState] = useState<GradientDragArm | null>(() => getGradientDragArm())
  const gradientArmRef = useRef(gradientArm)
  /** 渐变拖拽结束后浏览器会补发 click；用它吞掉这一次填充点击。 */
  const suppressFillClickRef = useRef(false)
  gradientArmRef.current = gradientArm
  const [gradientDrag, setGradientDrag] = useState<{ start: LassoPoint; end: LassoPoint } | null>(null)
  const gradientDragRef = useRef<{ start: LassoPoint; end: LassoPoint } | null>(null)
  gradientDragRef.current = gradientDrag
  const gradientPointerRef = useRef<{ pointerId: number } | null>(null)
  useEffect(() => subscribeGradientDrag(() => setGradientArmState(getGradientDragArm())), [])
  // CUT-04 Magic Wand：参数同步镜像 + 计算进度（时间片分块可观测）。
  const wandOptionsRef = useRef(wandOptions)
  wandOptionsRef.current = wandOptions
  const [wandProgress, setWandProgress] = useState<SelectionWandProgress | null>(null)
  /** 点击首点闭合的屏幕容差（px）；换算成文档距离时除以 zoom ⇒ 各缩放下手感一致。 */
  const LASSO_CLOSE_TOLERANCE_SCREEN_PX = 8
  const marqueeShapeRef = useRef(marqueeShape)
  marqueeShapeRef.current = marqueeShape
  const marqueeFrameRef = useRef<number | null>(null)
  const pendingMarqueeRef = useRef<DocumentRect | null>(null)
  const [marqueeDraftRect, setMarqueeDraftRect] = useState<DocumentRect | null>(null)
  // CUT-05-FIX：object 模式 box 拖拽的**橡皮筋**（虚线框，松手后交给 Provider）。
  const [objectBoxDraft, setObjectBoxDraft] = useState<DocumentRect | null>(null)
  // FIX5b：松手后到"新鲜覆盖度"就绪之间仍有约 0.5–1s 的计算延迟。
  // 期间继续显示**最终指示框**（而不是上一帧的小覆盖框），就绪后再切换为覆盖层。
  const [pendingMarqueeRect, setPendingMarqueeRect] = useState<DocumentRect | null>(null)
  // CUT-07-EYEDROPPER-FEEDBACK：点击取样时在光标处显示即时反馈（取色中/色块+hex/失败）。
  const [eyedropperFeedback, setEyedropperFeedback] = useState<{
    readonly id: number
    readonly x: number
    readonly y: number
    readonly status: 'sampling' | 'sampled' | 'failed'
    readonly color?: string
  } | null>(null)
  const marqueeDraftRectRef = useRef<DocumentRect | null>(null)
  // 本次拖拽是否真的产生过有效预览（极小/越界为 false；决定松手后是否显示等待虚线框）。
  const lastMarqueeValidRef = useRef(false)
  const updateMarqueeDraftRect = useCallback((rect: DocumentRect | null): void => {
    marqueeDraftRectRef.current = rect
    setMarqueeDraftRect(rect)
  }, [])
  const scheduleMarqueePreview = useCallback((rect: DocumentRect) => {
    pendingMarqueeRef.current = rect
    if (marqueeFrameRef.current !== null) return
    marqueeFrameRef.current = requestAnimationFrame(() => {
      marqueeFrameRef.current = null
      const pending = pendingMarqueeRef.current
      pendingMarqueeRef.current = null
      if (pending) lastMarqueeValidRef.current = selectionDraftController.previewMarquee(pending, marqueeShapeRef.current)
    })
  }, [selectionDraftController])

  // ---- CUT-03 Lasso：矢量草稿（文档坐标）与交互 ----
  /** Magic Wand 点击：按当前参数在文档点处生成预览（大图分块执行，进度写入 wand-status）。 */
  const runWandClick = useCallback(async (point: { readonly x: number; readonly y: number }) => {
    setWandProgress({ phase: 'compositing', chunks: 0 })
    const ok = await selectionDraftController.runWandAt(point, wandOptionsRef.current, (progress) => setWandProgress(progress))
    if (!ok) setWandProgress(null)
  }, [selectionDraftController])

  /** 清空矢量草稿（闭合/取消/切换工具/切作用域/换文档都必须无残留）。 */
  const clearLassoDraft = useCallback(() => {
    lassoPointerRef.current = null
    lassoDraftRef.current = null
    setLassoDraft(null)
    if (lassoFrameRef.current !== null) {
      cancelAnimationFrame(lassoFrameRef.current)
      lassoFrameRef.current = null
    }
  }, [])

  /** 物化：把闭合路径交给 draft 管线（作用域由编辑目标决定）；随后清空矢量草稿。 */
  const commitLasso = useCallback((points: readonly LassoPoint[]): boolean => {
    if (!canCloseLasso(points)) {
      clearLassoDraft()
      return false
    }
    const ok = selectionDraftController.materializeLasso(points)
    clearLassoDraft()
    return ok
  }, [clearLassoDraft, selectionDraftController])

  /** 闭合当前草稿（Freehand 收笔 / Polygonal 双击 / Enter / 点击首点）。 */
  const closeLasso = useCallback(() => {
    const draft = lassoDraftRef.current
    if (!draft) return
    commitLasso(draft.points)
  }, [commitLasso])

  /** 取消草稿：清空矢量草稿并丢弃未确认 draft（无残留、无历史）。 */
  const cancelLasso = useCallback(() => {
    clearLassoDraft()
    selectionDraftController.cancel()
  }, [clearLassoDraft, selectionDraftController])

  // 套索草稿激活时占用 Backspace/Enter/Esc（否则全局 Backspace 会删掉选中图层）。
  // 取样结果展示约 1.1s 后自动淡出；新的取样会替换旧反馈。
  /*
   * 对象选择出结果即确认。
   *
   * 参数栏不再提供"确认选区"按钮——选区工具本来就该边画边生效，
   * 让用户再点一次确认只是把内部状态机的细节暴露出来。
   */
  useEffect(() => {
    if (objectSelection?.status !== 'ready') return
    void selectionDraftController.confirm()
  }, [objectSelection?.status, selectionDraftController])

  // 选区指针：预生成“原位挖洞 + 选中内容”两张文档尺寸预览，拖动时隐藏原图层。
  useEffect(() => {
    if (activeToolId !== POINTER_TOOL_ID || confirmedSelection?.scope !== 'document' || selection.length !== 1) {
      setSelectionPreview(null)
      return
    }
    const target = document.layers[selection[0]!]
    if (target?.type !== 'image') { setSelectionPreview(null); return }
    const mask = maskCanvasFromCoverage(confirmedSelection.coverage)
    if (!mask) { setSelectionPreview(null); return }
    let canceled = false
    void buildSelectionMovePreviews({ document, layerId: target.id, selectionMask: mask }).then((urls) => {
      if (!canceled) setSelectionPreview(urls ?? null)
    }, () => setSelectionPreview(null))
    return () => { canceled = true }
  }, [activeToolId, confirmedSelection, document, selection])

  // 选区变化时预解码掩膜像素，供指针工具的命中判断同步读取。
  useEffect(() => {
    const definition = pixelSelection?.definition
    if (!definition) {
      selectionMaskRef.current = null
      return
    }
    /*
     * 选区可能是矢量（框选）或栅格（魔棒）——统一渲染成掩膜再取像素。
     * 只认栅格会让框选出来的选区"存在但拖不动"。
     */
    let canceled = false
    void (async () => {
      const canvas = await renderSelectionMask(document, definition)
      if (canceled || !canvas) return
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) return
      const imageData = context.getImageData(0, 0, canvas.width, canvas.height)
      selectionMaskRef.current = {
        key: JSON.stringify(definition),
        width: canvas.width,
        height: canvas.height,
        data: imageData.data as Uint8ClampedArray,
      }
    })()
    return () => { canceled = true }
  }, [document, pixelSelection, selection])

  useEffect(() => {
    if (!eyedropperFeedback || eyedropperFeedback.status === 'sampling') return
    const timer = window.setTimeout(() => setEyedropperFeedback(null), 1250)
    return () => window.clearTimeout(timer)
  }, [eyedropperFeedback])

  useEffect(() => {
    setLassoDraftKeyboardActive(lassoDraft !== null)
    return () => setLassoDraftKeyboardActive(false)
  }, [lassoDraft])

  // 切换工具 / 切换模式 / 切作用域 / 换文档 ⇒ 草稿必须清空（无残留）。
  useEffect(() => {
    clearLassoDraft()
    setWandProgress(null)
  }, [activeToolId, selectionMode, editTarget?.kind, editTarget?.layerId, document.id, clearLassoDraft])

  // SEL-MAGNETIC-01：磁吸模式预热边缘图（按文档 revision 缓存，pointermove 不重建）。
  useEffect(() => {
    if (activeToolId !== 'canvasforge.builtin.selection' || selectionMode !== 'magnetic') return
    void selectionDraftController.prepareMagneticEdgeMap()
  }, [activeToolId, selectionMode, selectionDraftController, document])

  /** 文档坐标 → 视口局部屏幕坐标（与 marquee 指示框同一约定：pan + doc*zoom）。 */
  const documentPointToScreen = useCallback((point: LassoPoint): { x: number; y: number } => {
    const current = viewportRef.current
    return { x: current.pan.x + point.x * current.zoom, y: current.pan.y + point.y * current.zoom }
  }, [])

  /** Freehand 采样（按最小文档距离 + 中点平滑），用 rAF 合并高频 pointermove。 */
  const sampleFreehandPoint = useCallback((raw: LassoPoint) => {
    const draft = lassoDraftRef.current
    if (!draft) return
    const next = appendFreehandPoint(draft.points, raw)
    lassoDraftRef.current = next === draft.points ? { ...draft, hover: raw } : { points: next, hover: raw }
    if (lassoFrameRef.current !== null) return
    lassoFrameRef.current = requestAnimationFrame(() => {
      lassoFrameRef.current = null
      setLassoDraft(lassoDraftRef.current)
    })
  }, [])
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; targetLayerId?: string } | null>(null)
  /** 钢笔落点（文档坐标）。为空表示还没开始画。 */
  const [penPoints, setPenPoints] = useState<readonly PathNode[]>([])
  const penPointsRef = useRef<readonly PathNode[]>([])
  const [activePenNode, setActivePenNode] = useState<number | null>(null)
  const textClickRef = useRef<{ pointerId: number; start: Point; current: Point; moved: boolean } | null>(null)
  const penState = useSyncExternalStore(subscribePenState, getPenState, getPenState)
  /**
   * 当前可编辑的路径图层：钢笔工具激活且只选中一个路径形状。
   *
   * 用工具激活而不是双击来进入，是因为这个编辑器里双击没有可靠的命中通道；
   * 选中路径后手柄直接出现，少一次猜测"这能不能编辑"。
   */
  const editablePath = (() => {
    if (activeToolId !== PEN_TOOL_ID || selection.length !== 1) return null
    const layer = document.layers[selection[0] as string]
    if (!layer || layer.type !== 'shape' || layer.shape !== 'path' || !layer.pathData) return null
    return layer
  })()
  const dragNodeRef = useRef<{ index: number; layerId: string } | null>(null)
  const [activePathNode, setActivePathNode] = useState<number | null>(null)
  useEffect(() => { setActivePathNode(null) }, [editablePath?.id])
  const [processorError, setProcessorError] = useState<ProcessorErrorNoticeState | null>(null)
  // 完整的编辑器上下文：填充目标解析需要整对象（选区、文档、editTarget 一起看）。
  const editorContext = useEditor()
  const brushCommitQueueRef = useRef<Promise<void>>(Promise.resolve())

  const setMountElement = session.setMountElement

  const applyViewport = useCallback((next: ViewportState) => {
    if (!isFiniteViewport(next)) return
    // Keep synchronous consumers (ResizeObserver and engine effects) on the
    // same viewport that is being scheduled for React state. Without this,
    // the second resize callback can read the pre-fit { zoom: 1, pan: 0 }
    // value and undo the initial fit before React re-renders.
    viewportRef.current = next
    setViewportState(next)
    onViewportChange?.(next)
    if (session.status.state === 'ready') session.status.engine.setViewport(next)
  }, [onViewportChange, session.status])


  useEffect(() => {
    const doc = containerRef.current?.ownerDocument
    if (!doc) return
    const isTypingTarget = (target: EventTarget | null): boolean => target instanceof HTMLElement
      && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
    const onKeyDown = (event: KeyboardEvent): void => {
      // 钢笔：Enter 完成、Esc 放弃当前落点。
      if (penPointsRef.current.length > 0) {
        if (event.key === 'Enter') { event.preventDefault(); void commitPenPath(); return }
        if (event.key === 'Escape') { event.preventDefault(); penPointsRef.current = []; setPenPoints([]); return }
      }
      if (event.code !== 'Space' || isTypingTarget(event.target)) return
      spacePanRef.current = true
      event.preventDefault()
    }
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.code === 'Space') spacePanRef.current = false
    }
    const onBlur = (): void => { spacePanRef.current = false }
    doc.addEventListener('keydown', onKeyDown)
    doc.addEventListener('keyup', onKeyUp)
    doc.defaultView?.addEventListener('blur', onBlur)
    return () => {
      doc.removeEventListener('keydown', onKeyDown)
      doc.removeEventListener('keyup', onKeyUp)
      doc.defaultView?.removeEventListener('blur', onBlur)
    }
  }, [])

  const fit = useCallback((): boolean => {
    const container = containerRef.current
    if (!container || container.clientWidth <= 0 || container.clientHeight <= 0) return false
    const status = session.status
    // 引擎没就绪时不猜视口：等 ready 后由下面的 effect 调一次原生 fit。
    if (status.state !== 'ready') return false
    if (typeof status.engine.fitViewport === 'function') {
      // 交给 Leafer 原生 `zoom(bounds, padding)`：按文档矩形适应，padding 顺序是
      // [top, right, bottom, left]（CSS 顺序）；标尺占位 + 24px 视觉留白。
      // 原生 fit 会同步发 viewportChanged；主订阅可能还没挂上，这里先接一次，
      // 否则紧接着的 ResizeObserver 会拿挂载时的旧 zoom 居中，把 fit 覆盖掉。
      const unsubscribe = status.engine.subscribe?.('viewportChanged', (next) => {
        viewportRef.current = next
      })
      const fitted = status.engine.fitViewport([
        RULER_INSETS.top + 24,
        RULER_INSETS.right + 24,
        RULER_INSETS.bottom + 24,
        RULER_INSETS.left + 24,
      ])
      unsubscribe?.()
      if (fitted === false) return false
      return true
    }
    const next = fitDocument(
      { width: document.canvas.width, height: document.canvas.height },
      { width: container.clientWidth, height: container.clientHeight },
      24,
      RULER_INSETS,
    )
    applyViewport(next)
    return true
  }, [applyViewport, document.canvas.height, document.canvas.width, session.status])

  // CUT-07：裁切/撤销裁切会改变文档画布尺寸 ⇒ 自动 fit 到新画布。
  const canvasSizeRef = useRef<{ width: number; height: number }>({ width: document.canvas.width, height: document.canvas.height })
  useEffect(() => {
    const previous = canvasSizeRef.current
    const next = { width: document.canvas.width, height: document.canvas.height }
    if (previous.width === next.width && previous.height === next.height) return
    canvasSizeRef.current = next
    fit()
  }, [document.canvas.height, document.canvas.width, fit])

  const centerAtCurrentZoom = useCallback((): boolean => {
    const container = containerRef.current
    if (!container || container.clientWidth <= 0 || container.clientHeight <= 0) return false
    // 引擎是唯一事实源：fit 后 React ref 可能还没收到事件，不能拿旧 zoom 居中。
    const current = session.status.state === 'ready' ? (session.status.engine.getViewport?.() ?? viewportRef.current) : viewportRef.current
    applyViewport({
      zoom: current.zoom,
      pan: {
        x: RULER_INSETS.left + (container.clientWidth - RULER_INSETS.left - RULER_INSETS.right - document.canvas.width * current.zoom) / 2,
        y: RULER_INSETS.top + (container.clientHeight - RULER_INSETS.top - RULER_INSETS.bottom - document.canvas.height * current.zoom) / 2,
      },
    })
    return true
  }, [applyViewport, document.canvas.height, document.canvas.width, session.status])

  const zoomAroundCenter = useCallback((nextZoom: number) => {
    const status = session.status
    if (status.state === 'ready' && typeof status.engine.setZoom === 'function') {
      // 原生缩放围绕画布中心；覆盖层通过 viewportChanged 同步。
      status.engine.setZoom(nextZoom)
      return
    }
    const container = containerRef.current
    if (!container) return
    applyViewport(zoomAtPoint(
      viewport,
      { x: container.clientWidth / 2, y: container.clientHeight / 2 },
      nextZoom,
    ))
  }, [applyViewport, session.status, viewport])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    setMountElement(container)

    // ResizeObserver measures dimensions only; it never calls setViewport.
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => {
        const currentStatus = sessionStatusRef.current
        if (currentStatus.state === 'ready') {
          currentStatus.engine.resize?.({
            width: container.clientWidth,
            height: container.clientHeight,
          })
        }
        if (!didInitialFitRef.current) {
          if (fit()) didInitialFitRef.current = true
        } else {
          centerAtCurrentZoom()
        }
      })
      observer.observe(container)
      observerRef.current = observer
      if (!didInitialFitRef.current && fit()) didInitialFitRef.current = true
    }

    return () => {
      observerRef.current?.disconnect()
      observerRef.current = null
      setMountElement(null)
    }
  }, [centerAtCurrentZoom, fit, setMountElement])

  // 引擎刚就绪时：没有初始视口就先做一次原生 fit；有的话应用恢复的视口。
  // 之后只由原生手势/显式 fit/zoom 驱动，不再每次渲染回推。
  useEffect(() => {
    if (session.status.state !== 'ready') return
    if (!didInitialFitRef.current) {
      if (fit()) didInitialFitRef.current = true
      return
    }
    // 只在恢复会话时应用一次 initialViewport；不要用 viewportRef 回推，
    // 否则 fit 刚算出的缩放会被挂载时的初始值覆盖。
    if (initialViewport && !initialViewportAppliedRef.current) {
      initialViewportAppliedRef.current = true
      session.status.engine.setViewport(initialViewport)
    }
  }, [document.id, fit, initialViewport, session.status])

  /*
   * 视口状态以引擎为唯一事实源：原生滚轮/平移/捏合改完 zoomLayer 后，桥只发
   * `viewportChanged`，这里更新 React 状态（标尺、网格、选区 ants 跟随）。
   *
   * 不能再把 `viewport` 反向推给 `engine.setViewport`——那会和原生手势互相覆盖，
   * 也会把引擎刚算出的 pan 再写回去。
   */
  useEffect(() => {
    if (session.status.state !== 'ready') return
    return session.status.engine.subscribe('viewportChanged', (next) => {
      if (!isFiniteViewport(next)) return
      const current = viewportRef.current
      if (
        Math.abs(current.zoom - next.zoom) < 1e-6
        && Math.abs(current.pan.x - next.pan.x) < 1e-6
        && Math.abs(current.pan.y - next.pan.y) < 1e-6
      ) return
      viewportRef.current = next
      setViewportState(next)
      onViewportChange?.(next)
    })
  }, [onViewportChange, session.status])

  // CUT-07-BACKDROP-01：引擎 ready / 模式 / 文档变化时同步仅视图背景模式。
  useEffect(() => {
    if (session.status.state !== 'ready') return
    applyBackgroundPreview(session.status.engine, backgroundPreview)
  }, [backgroundPreview, document.id, session.status])

  // Leafer's Editor installs native pointer handlers on its canvas. Suspend
  // those handlers before a brush gesture reaches the canvas; React bubbling
  // handlers are too late to reliably win that race. The document selection
  // itself remains intact, so the mask target stays active while painting.
  useEffect(() => {
    if (session.status.state !== 'ready') return
    session.status.engine.setInteractionMode?.(
      activeToolId === 'canvasforge.builtin.mask-brush'
        ? 'mask-brush'
        : activeToolId === 'canvasforge.builtin.move' ? 'pan' : 'select',
    )
    // 工具 id → 绘制工具。用表而不是三元链：形状组还会继续加成员，
    // 每加一个就要改这里的分支，漏改的表现是「点了工具没反应」。
    const drawingTool = activeToolId ? DRAWING_TOOL_BY_ID[activeToolId] ?? null : null
    session.status.engine.setDrawingTool?.(drawingTool)
    /*
     * 除指针/移动外的工具都独占指针。
     *
     * 选区、裁切、取色、油漆桶、蒙版画笔、钢笔、图形绘制……它们用拖拽完成自己的工作，
     * 期间图层不能被拖动，否则一次拖拽会同时"画框"和"搬图"。
     */
    // 选区指针在已有选区时独占指针，避免 Leafer 原生 Dragger 同时拖动图层。
    const pointerOwnsSelection = activeToolId === POINTER_TOOL_ID && Boolean(confirmedSelection || selectionDraft?.coverage)
    session.status.engine.setToolOwnsPointer?.(pointerOwnsSelection || !OBJECT_TOOL_IDS.has(activeToolId))
    session.status.engine.setDrawingStyle?.(drawingStyle)
  }, [activeToolId, confirmedSelection, drawingStyle, selectionDraft, session.status])

  useEffect(() => {
    if (session.status.state !== 'ready') return
    session.status.engine.setMaskBrushStyle?.(maskBrushSettings)
  }, [maskBrushSettings, session.status])

  const handlePointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    // Selection 工具：左键拖拽绘制 Marquee。
    // 必须在捕获阶段拦下并阻止冒泡 —— 否则 Leafer 的 Editor 会把同一手势当成图层拖拽/框选。
    // 只在**画布容器**上开始 Marquee：视口里还有缩放/适配按钮、标尺等 UI，
    // 它们是视口的后代，若一并拦截，点击导航按钮会被当成拖拽（实测会吃掉 zoom 按钮）。
    const isCanvasTarget = Boolean((event.target as HTMLElement | null)?.closest('.canvasforge-canvas-container'))
    /*
     * 非画布目标（缩放/适配按钮、标尺等视口内 UI）直接放行。
     *
     * 这个处理器同时挂在捕获与冒泡阶段，若不早退，它会替按钮跑一遍
     * focus/setPointerCapture，按钮自己的 click 就收不到——表现为
     * "点 -、+、适应窗口 全都没反应"。
     */
    if (!isCanvasTarget) return
    /*
     * 按住空格或中键时，指针归 Leafer 原生视口（平移）。
     *
     * 这里只做“让路”，不再自己算 pan：平移由 design 视口的 holdSpaceKey /
     * holdMiddleKey 完成，避免同一手势被两套逻辑各移动一次。
     */
    if (event.button === 1 || (event.button === 0 && spacePanRef.current)) return
    /*
     * 钢笔：在这里落点而不是在 click 里。
     *
     * `click` 要等 pointerup 之后才触发，此时拖动已经结束，拿不到控制柄；
     * 只有 pointerdown 才能同时覆盖"单击落点"与"按下拖出曲线"两种手势。
     */
    /*
     * 选区指针：在选区内部按下并拖动，搬运选区内的像素。
     *
     * 没有选区、或选中的不是单个图像图层时完全不接管——此时它和普通选择一样。
     * 这里只负责手势与偏移跟踪；像素搬运在松手时提交。
     */
    // 指针工具和选区工具都允许在已确认选区内部拖动像素；
    // 否则选区工具会把这次拖拽当成新的橡皮筋。
    // 工具栏的“指针”是 PLACEHOLDER_TOOL_ID；POINTER_TOOL_ID 是插件工具，两者都要支持拖动选区。
    const selectionMoveTool = activeToolId === PLACEHOLDER_TOOL_ID || activeToolId === POINTER_TOOL_ID || activeToolId === 'canvasforge.builtin.selection'
    // Add/Subtract/Intersect 模式下，选区内部的按下必须开始新的布尔框选，而不是移动像素。
    if (isCanvasTarget && event.button === 0 && selectionMoveTool && (selectionDraftController.getSelectionOperation?.() ?? 'replace') === 'replace') {
      const targetLayer = selection.length === 1 ? document.layers[selection[0]!] : undefined
      const draftCoverage = selectionDraft?.coverage
      // 已确认的文档级覆盖度是同步可用的；不能只依赖异步解码的 mask，否则刚确认就拖会误开新框。
      const confirmedCoverage = confirmedSelection?.scope === 'document' ? confirmedSelection.coverage : undefined
      // 文档级选区不一定伴随"当前图层"选中；移动虚线框只依赖 coverage，不依赖图层。
      const hasDocumentCoverage = Boolean(draftCoverage || confirmedCoverage)
      if (hasDocumentCoverage || (targetLayer?.type === 'image' && pixelSelection?.definition)) {
        const rect = event.currentTarget.getBoundingClientRect()
        const start = screenToDocument(viewportRef.current, { x: event.clientX - rect.left, y: event.clientY - rect.top })
        const mask = selectionMaskRef.current
        const px = Math.round(start.x)
        const py = Math.round(start.y)
        /*
         * 覆盖度直接取自草稿（若存在），否则用已确认选区的掩膜。
         * 草稿是"刚拖完的框"，用户心里的选区就是它。
         */
        const coverage = draftCoverage
          ? (px >= 0 && py >= 0 && px < draftCoverage.width && py < draftCoverage.height
            ? draftCoverage.coverage[py * draftCoverage.width + px] ?? 0
            : -1)
          : confirmedCoverage
            ? (px >= 0 && py >= 0 && px < confirmedCoverage.width && py < confirmedCoverage.height
              ? confirmedCoverage.coverage[py * confirmedCoverage.width + px] ?? 0
              : -1)
            : (mask && px >= 0 && py >= 0 && px < mask.width && py < mask.height
              ? mask.data[(py * mask.width + px) * 4] ?? 0
              : -1)
        const inside = coverage > 128
        if (inside) {
          event.preventDefault()
          event.stopPropagation()
          event.currentTarget.focus({ preventScroll: true })
          event.currentTarget.setPointerCapture(event.pointerId)
          const pixelMove = activeToolId === POINTER_TOOL_ID && targetLayer?.type === 'image'
          selectionMoveRef.current = { layerId: targetLayer?.id ?? '', mode: pixelMove ? 'pixels' : 'outline', start, offset: { x: 0, y: 0 } }
          selectionAntsRef.current = event.currentTarget.querySelector<HTMLElement>('[data-canvasforge-region="selection-ants"]')
          if (selectionAntsRef.current) selectionAntsRef.current.style.transform = 'translate(0px, 0px)'
          if (pixelMove && selectionPreview) {
            sessionStatusRef.current.state === 'ready' && sessionStatusRef.current.engine.setLayerPreviewHidden?.(targetLayer!.id, true)
            setPreviewMoving(true)
            if (selectionContentRef.current) selectionContentRef.current.style.transform = 'translate(0px, 0px)'
          }
          return
        }
      }
    }
    if (isCanvasTarget && event.button === 0 && activeToolId === 'canvasforge.builtin.text') {
      const rect = event.currentTarget.getBoundingClientRect()
      const point = screenToDocument(viewport, { x: event.clientX - rect.left, y: event.clientY - rect.top })
      // 文本对象与空白都交给 Leafer 原生 Editor：文本可选中/拖拽，空白拖动走官方框选。
      textClickRef.current = { pointerId: event.pointerId, start: point, current: point, moved: false }
      return
    }
    if (isCanvasTarget && event.button === 0 && activeToolId === PEN_TOOL_ID) {
      event.preventDefault()
      event.stopPropagation()
      const rect = event.currentTarget.getBoundingClientRect()
      const point = screenToDocument(viewportRef.current, { x: event.clientX - rect.left, y: event.clientY - rect.top })
      let current = penPointsRef.current
      /*
       * 编辑/删除模式：点击已有控制点是在操作节点，不能再追加一个新点。
       * 命中检测放在画布层，预览 SVG 保持 pointer-events:none，避免和画布手势抢事件。
       */
      if (penState.nodeMode === 'edit' || penState.nodeMode === 'delete') {
        const hitRadius = 10 / Math.max(0.01, viewportRef.current.zoom)
        const controlRadius = 8 / Math.max(0.01, viewportRef.current.zoom)
        const nodeIndex = current.findIndex((node) => Math.hypot(point.x - node.point.x, point.y - node.point.y) <= hitRadius)
        if (nodeIndex >= 0) {
          if (penState.nodeMode === 'delete') {
            const next = current.filter((_, index) => index !== nodeIndex)
            penPointsRef.current = next
            setPenPoints(next)
            setActivePenNode(null)
            return
          }
          setActivePenNode(nodeIndex)
          const origin = point
          const original = current
          const move = (moveEvent: PointerEvent) => {
            const dragPoint = screenToDocument(viewportRef.current, { x: moveEvent.clientX - rect.left, y: moveEvent.clientY - rect.top })
            const dx = dragPoint.x - origin.x
            const dy = dragPoint.y - origin.y
            const next = original.map((item, index) => (index === nodeIndex ? shiftNode(item, dx, dy) : item))
            penPointsRef.current = next
            setPenPoints(next)
          }
          const finish = () => {
            window.removeEventListener('pointermove', move)
            window.removeEventListener('pointerup', finish)
          }
          window.addEventListener('pointermove', move)
          window.addEventListener('pointerup', finish)
          return
        }
        const controlHit = current.flatMap((item, index) => {
          const defaults = activePenNode === index ? defaultNodeHandles(current, index) : undefined
          return (['in', 'out'] as const).map((side) => ({
            index,
            side,
            point: (side === 'in' ? item.in : item.out) ?? (side === 'in' ? defaults?.in : defaults?.out),
          }))
        }).find((entry) => entry.point && Math.hypot(point.x - entry.point.x, point.y - entry.point.y) <= controlRadius)
        if (controlHit?.point) {
          setActivePenNode(controlHit.index)
          const move = (moveEvent: PointerEvent) => {
            const dragPoint = screenToDocument(viewportRef.current, { x: moveEvent.clientX - rect.left, y: moveEvent.clientY - rect.top })
            const next = penPointsRef.current.map((item, index) => index === controlHit.index
              ? { ...item, [controlHit.side]: { x: dragPoint.x, y: dragPoint.y } }
              : item)
            penPointsRef.current = next
            setPenPoints(next)
          }
          const finish = () => {
            window.removeEventListener('pointermove', move)
            window.removeEventListener('pointerup', finish)
          }
          window.addEventListener('pointermove', move)
          window.addEventListener('pointerup', finish)
          return
        }
        // 编辑模式下点空白不落点，避免误加节点。
        return
      }
      const first = current[0]
      if (first && current.length >= 3 && Math.hypot(point.x - first.point.x, point.y - first.point.y) <= 10) {
        void commitPenPath()
        return
      }
      const node: PathNode = { point }
      penPointsRef.current = [...current, node]
      setPenPoints(penPointsRef.current)
      const move = (moveEvent: PointerEvent) => {
        const dragPoint = screenToDocument(viewportRef.current, { x: moveEvent.clientX - rect.left, y: moveEvent.clientY - rect.top })
        const dx = dragPoint.x - point.x
        const dy = dragPoint.y - point.y
        if (Math.hypot(dx, dy) < 3) return
        const nodes = penPointsRef.current
        const lastIndex = nodes.length - 1
        const next: PathNode[] = nodes.map((item, index) => index === lastIndex
          ? { point: item.point, in: { x: point.x - dx, y: point.y - dy }, out: { x: point.x + dx, y: point.y + dy } }
          : item)
        penPointsRef.current = next
        setPenPoints(next)
      }
      const finish = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', finish)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', finish)
      return
    }
    // FILL-GRADIENT-02：armed 时优先接管画布左键拖拽（不得开始选区/图层拖拽）。
    if (isCanvasTarget && event.button === 0 && gradientArmRef.current) {
      event.preventDefault()
      event.stopPropagation()
      event.currentTarget.focus({ preventScroll: true })
      event.currentTarget.setPointerCapture(event.pointerId)
      const bounds = event.currentTarget.getBoundingClientRect()
      const point = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
      gradientPointerRef.current = { pointerId: event.pointerId }
      // 任何一次 armed 画布手势后的补发 click 都不得再落一次填充（含 Esc 取消）。
      suppressFillClickRef.current = true
      const draft = { start: point, end: point }
      gradientDragRef.current = draft
      setGradientDrag(draft)
      return
    }
    // CUT-07 裁切工具：画布左键拖拽定义裁切矩形（overlay 控制点自行 stopPropagation）。
    // CUT-07-EYEDROPPER：画布左键点击采样文档原生合成像素，写入当前填充色。
    if (isCanvasTarget && event.button === 0 && activeToolId === 'canvasforge.builtin.eyedropper') {
      event.preventDefault()
      event.stopPropagation()
      const bounds = event.currentTarget.getBoundingClientRect()
      const localX = event.clientX - bounds.left
      const localY = event.clientY - bounds.top
      const id = Date.now() + Math.random()
      setEyedropperFeedback({ id, x: localX, y: localY, status: 'sampling' })
      const point = screenToDocument(viewportRef.current, { x: localX, y: localY })
      void sampleDocumentColor(document, point).then((color) => {
        setEyedropperFeedback((previous) => previous?.id === id
          ? { id, x: localX, y: localY, status: color ? 'sampled' : 'failed', color }
          : previous)
        if (color) setDrawingStyle({ fill: color })
      }).catch(() => {
        setEyedropperFeedback((previous) => previous?.id === id
          ? { id, x: localX, y: localY, status: 'failed' }
          : previous)
      })
      return
    }
    if (isCanvasTarget && event.button === 0 && activeToolId === 'canvasforge.builtin.crop') {
      event.preventDefault()
      event.stopPropagation()
      event.currentTarget.focus({ preventScroll: true })
      const bounds = event.currentTarget.getBoundingClientRect()
      const point = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
      event.currentTarget.setPointerCapture(event.pointerId)
      // CROP-MOVE：在已有裁切框**内部**按下 ⇒ 拖拽整个框（宽高不变、夹取在画布内）；
      // 在框外按下 ⇒ 重新绘制（起点夹到画布内，拖拽过程也不得超出画布）。
      if (cropFrame && isPointInCropRect(point, cropFrame)) {
        cropDragRef.current = { pointerId: event.pointerId, mode: 'move', start: point, frame: cropFrame }
        return
      }
      const clampedStart = clampCropPoint(point, document.canvas)
      cropDragRef.current = { pointerId: event.pointerId, mode: 'draw', start: clampedStart }
      setCropFrame({ x: clampedStart.x, y: clampedStart.y, width: 1, height: 1 })
      return
    }
    if (isCanvasTarget && event.button === 0 && activeToolId === 'canvasforge.builtin.selection') {
      // Selection 工具拥有画布上的左键手势：先拦下（否则 Leafer 会把它当成图层拖拽/框选）。
      event.preventDefault()
      event.stopPropagation()
      const lassoMode = selectionModeRef.current
      if (lassoMode === 'wand') {
        const bounds = event.currentTarget.getBoundingClientRect()
        const point = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
        event.currentTarget.focus({ preventScroll: true })
        void runWandClick(point)
        return
      }
      if (lassoMode === 'object') {
        const bounds = event.currentTarget.getBoundingClientRect()
        const point = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
        event.currentTarget.focus({ preventScroll: true })
        if (objectSelectionRef.current.prompt === 'point') {
          /*
           * Shift+点击追加提示点。
           *
           * 折痕会把目标切成几块，单点只能圈住一块；追加点后模型把这些块当成
           * 同一个对象合成一个掩膜。普通点击仍然重新开始。
           */
          const accumulated = event.shiftKey ? [...objectPointsRef.current, point] : [point]
          objectPointsRef.current = accumulated
          objectSelectionActions.run(accumulated.length > 1
            ? { kind: 'points', points: accumulated }
            : { kind: 'point', point })
          return
        }
        event.currentTarget.setPointerCapture(event.pointerId)
        objectDragRef.current = { pointerId: event.pointerId, start: point }
        return
      }
      if (lassoMode === 'freehand' || lassoMode === 'polygonal' || lassoMode === 'magnetic') {
        const bounds = event.currentTarget.getBoundingClientRect()
        const point = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
        event.currentTarget.focus({ preventScroll: true })
        if (lassoMode === 'freehand' || lassoMode === 'magnetic') {
          event.currentTarget.setPointerCapture(event.pointerId)
          lassoPointerRef.current = { pointerId: event.pointerId }
          const start = lassoMode === 'magnetic' ? selectionDraftController.snapMagneticPoint(point) : point
          const draft = { points: [start] as readonly LassoPoint[], hover: start }
          lassoDraftRef.current = draft
          setLassoDraft(draft)
          if (lassoMode === 'magnetic') void selectionDraftController.prepareMagneticEdgeMap()
          return
        }
        // Polygonal：点首点附近（屏幕容差换算成文档距离）⇒ 闭合；否则加点。
        const currentDraft = lassoDraftRef.current
        if (currentDraft && currentDraft.points.length >= 3
          && isNearLassoStart(currentDraft.points, point, LASSO_CLOSE_TOLERANCE_SCREEN_PX / viewportRef.current.zoom)) {
          closeLasso()
          return
        }
        const points = currentDraft ? appendPolygonPoint(currentDraft.points, point) : [point]
        const next = { points, hover: point }
        lassoDraftRef.current = next
        setLassoDraft(next)
        return
      }
      // Marquee：再问能不能开始（旋转/斜切图层会被冻结契约拒绝 ⇒ 不进入拖拽、给提示，见 P2-2）。
      if (!selectionDraftController.beginMarquee()) return
      event.currentTarget.focus({ preventScroll: true })
      event.currentTarget.setPointerCapture(event.pointerId)
      const bounds = event.currentTarget.getBoundingClientRect()
      const start = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
      marqueeDragRef.current = { pointerId: event.pointerId, start }
      setPendingMarqueeRect(null)
      lastMarqueeValidRef.current = false
      updateMarqueeDraftRect({ x: start.x, y: start.y, width: 0, height: 0 })
      return
    }
    if (event.button !== 0) return
    event.currentTarget.focus({ preventScroll: true })
    if (activeToolId === 'canvasforge.builtin.mask-brush') {
      // Brush mode owns the gesture even when the current target is not a
      // mask-capable image. Leafer 侧的隔离靠引擎把 Editor 关掉、并让
      // `tree.hitChildren = false`（见 leafer-canvas-bridge 的
      // syncTreeHitTesting），而不是在这里 stopPropagation()。
      //
      // 关键：这里**绝不能**调用 stopPropagation()。React 19 把事件委托挂在
      // 根容器上并在**捕获阶段**派发合成事件，此时调用 stopPropagation() 会
      // 同时阻止原生事件继续下沉到 Leafer 的 view —— 实测
      // `leafer:pointer.down`/`drag.start` 计数为 0，Pen 预览永远画不出来
      // （画布在整个拖拽期间像素零变化），也就没有“绘制轨迹”。
      event.preventDefault()
      const layer = selection.length === 1 ? document.layers[selection[0]!] : undefined
      const target = maskBrushSettings.target
      if (!layer || layer.type !== 'image') return
      if (target === 'mask' && (!layer.mask?.assetId || layer.mask.enabled === false || !processor)) return
      const rect = event.currentTarget.getBoundingClientRect()
      const point = screenToDocument(viewport, { x: event.clientX - rect.left, y: event.clientY - rect.top })
      brushRef.current = {
        pointerId: event.pointerId,
        layerId: layer.id,
        target,
        strokes: [{
          x: point.x,
          y: point.y,
          radius: maskBrushSettings.radius,
          opacity: maskBrushSettings.opacity,
          hardness: maskBrushSettings.hardness,
          pressure: getPointerPressure(event),
        }],
      }
      // Do not capture the pointer here. Leafer's native DragEvent handler
      // must keep receiving the pointer stream so its Pen can draw the live
      // stroke; React only observes the same bubbling events and commits the
      // collected points on pointerup.
      event.preventDefault()
      return
    }
    /*
     * 其余左键手势（点选、框选、拖动图层）由 Leafer 原生 Editor 处理。
     * 视口平移/缩放也交给引擎：design 视口的空格/中键与 `move.drag`
     * 已在桥上启用，React 不再自己算 pan/zoom。
     */
  }, [activeToolId, cropFrame, document, maskBrushSettings, penState.nodeMode, processor, selection, selectionPreview, setCropFrame, viewport])

  const handlePointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const textClick = textClickRef.current
    if (textClick && textClick.pointerId === event.pointerId) {
      const bounds = event.currentTarget.getBoundingClientRect()
      const point = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
      textClick.current = point
      if (Math.hypot(point.x - textClick.start.x, point.y - textClick.start.y) >= 4) textClick.moved = true
      return
    }
    const moving = selectionMoveRef.current
    if (moving) {
      const bounds = event.currentTarget.getBoundingClientRect()
      const point = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
      const offset = { x: Math.round(point.x - moving.start.x), y: Math.round(point.y - moving.start.y) }
      moving.offset = offset
      moveCountRef.current += 1
      const ants = selectionAntsRef.current
      if (ants) ants.style.transform = `translate(${offset.x * viewportRef.current.zoom}px, ${offset.y * viewportRef.current.zoom}px)`
      if (selectionContentRef.current) selectionContentRef.current.style.transform = `translate(${offset.x * viewportRef.current.zoom}px, ${offset.y * viewportRef.current.zoom}px)`
      return
    }
    const gradientPointer = gradientPointerRef.current
    if (gradientPointer && gradientPointer.pointerId === event.pointerId) {
      const bounds = event.currentTarget.getBoundingClientRect()
      const end = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
      const current = gradientDragRef.current
      if (current) {
        const next = { start: current.start, end }
        gradientDragRef.current = next
        setGradientDrag(next)
      }
      return
    }
    const cropDrag = cropDragRef.current
    if (cropDrag && cropDrag.pointerId === event.pointerId) {
      const bounds = event.currentTarget.getBoundingClientRect()
      const current = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
      if (cropDrag.mode === 'move') {
        if (!cropDrag.frame) return
        setCropFrame(moveCropRect({
          frame: cropDrag.frame,
          delta: { x: current.x - cropDrag.start.x, y: current.y - cropDrag.start.y },
          canvas: document.canvas,
        }))
        return
      }
      const clampedCurrent = clampCropPoint(current, document.canvas)
      if (cropAspectRatio !== null) {
        setCropFrame(constrainCropDrawToAspect({
          start: cropDrag.start,
          current: clampedCurrent,
          aspect: cropAspectRatio,
          canvas: document.canvas,
        }))
        return
      }
      const raw = {
        x: Math.min(cropDrag.start.x, clampedCurrent.x),
        y: Math.min(cropDrag.start.y, clampedCurrent.y),
        width: Math.abs(clampedCurrent.x - cropDrag.start.x),
        height: Math.abs(clampedCurrent.y - cropDrag.start.y),
      }
      setCropFrame(normalizeCropRect(raw, document.canvas) ?? {
        x: Math.min(cropDrag.start.x, Math.max(0, document.canvas.width - 1)),
        y: Math.min(cropDrag.start.y, Math.max(0, document.canvas.height - 1)),
        width: 1,
        height: 1,
      })
      return
    }
    // CUT-03 套索：Freehand 采样 / Polygonal 悬停点（未闭合前只更新矢量预览）。
    const lassoMode = selectionModeRef.current
    const lassoPointer = lassoPointerRef.current
    if ((lassoMode === 'freehand' || lassoMode === 'magnetic') && lassoPointer && lassoPointer.pointerId === event.pointerId) {
      const bounds = event.currentTarget.getBoundingClientRect()
      const raw = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
      sampleFreehandPoint(lassoMode === 'magnetic' ? selectionDraftController.snapMagneticPoint(raw) : raw)
      return
    }
    if (lassoMode === 'polygonal' && lassoDraftRef.current) {
      const bounds = event.currentTarget.getBoundingClientRect()
      const hover = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
      lassoDraftRef.current = { ...lassoDraftRef.current, hover }
      setLassoDraft(lassoDraftRef.current)
      return
    }
    // CUT-05-FIX：object 模式的 box 拖拽期间显示橡皮筋（与 marquee 同一套文档矩形/样式）。
    const objectDrag = objectDragRef.current
    if (objectDrag && objectDrag.pointerId === event.pointerId
      && lassoMode === 'object' && objectSelectionRef.current.prompt === 'box') {
      const bounds = event.currentTarget.getBoundingClientRect()
      const current = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
      setObjectBoxDraft(createMarqueeDocumentRect({
        start: objectDrag.start,
        current,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
      }))
      return
    }
    const marqueeDrag = marqueeDragRef.current
    if (marqueeDrag && marqueeDrag.pointerId === event.pointerId) {
      const bounds = event.currentTarget.getBoundingClientRect()
      const current = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
      // Shift = 正方形/正圆，Alt = 以起点为中心；反向拖拽在这里归一化。
      const rect = createMarqueeDocumentRect({
        start: marqueeDrag.start,
        current,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
      })
      updateMarqueeDraftRect(rect)
      // FIX7：拖拽中**不**逐帧计算新选区 —— 只保留"原来的选区"显示，避免新框/色块。
      return
    }
    const brush = brushRef.current
    if (brush && brush.pointerId === event.pointerId) {
      const rect = event.currentTarget.getBoundingClientRect()
      const point = screenToDocument(viewport, { x: event.clientX - rect.left, y: event.clientY - rect.top })
      const previous = brush.strokes[brush.strokes.length - 1]!
      if (Math.hypot(point.x - previous.x, point.y - previous.y) >= 3) {
        brush.strokes.push({
          x: point.x,
          y: point.y,
          radius: maskBrushSettings.radius,
          opacity: maskBrushSettings.opacity,
          hardness: maskBrushSettings.hardness,
          pressure: getPointerPressure(event),
        })
      }
      return
    }
  }, [cropAspectRatio, maskBrushSettings, viewport])

  const commitNormalBrush = useCallback(async (layerId: string, strokes: Array<{ x: number; y: number; radius: number; opacity: number; hardness: number; pressure?: number }>): Promise<void> => {
    const current = getCurrentDocument()
    const layer = current.layers[layerId]
    if (layer?.type !== 'image') return
    const asset = current.assets[layer.assetId]
    if (!asset) return
    const resolved = await new AssetResolver().resolve(asset)
    let image: ImageBitmap | HTMLImageElement
    try {
      image = await createImageBitmap(resolved.blob)
    } catch {
      const url = URL.createObjectURL(resolved.blob)
      try {
        image = await new Promise<HTMLImageElement>((resolve, reject) => {
          const element = new Image()
          element.onload = () => resolve(element)
          element.onerror = () => reject(new Error('Brush: layer image decode failed'))
          element.src = url
        })
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    const width = image instanceof HTMLImageElement ? (image.naturalWidth || image.width) : image.width
    const height = image instanceof HTMLImageElement ? (image.naturalHeight || image.height) : image.height
    const canvas = globalThis.document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return
    context.drawImage(image, 0, 0, width, height)
    const scaleX = width / Math.max(1, layer.size.width)
    const scaleY = height / Math.max(1, layer.size.height)
    for (const stroke of strokes) {
      const point = documentToImagePoint(layer, { x: stroke.x, y: stroke.y })
      const x = point.x * scaleX
      const y = point.y * scaleY
      const radius = Math.max(0.5, stroke.radius * Math.max(scaleX, scaleY) * (stroke.pressure ?? 1))
      const alpha = Math.max(0, Math.min(1, stroke.opacity))
      context.save()
      context.globalCompositeOperation = 'source-over'
      if (stroke.hardness >= 0.999) {
        context.globalAlpha = alpha
        context.fillStyle = drawingStyle.fill
        context.beginPath()
        context.arc(x, y, radius, 0, Math.PI * 2)
        context.fill()
      } else {
        const gradient = context.createRadialGradient(x, y, radius * Math.max(0, stroke.hardness), x, y, radius)
        gradient.addColorStop(0, drawingStyle.fill)
        gradient.addColorStop(1, 'rgba(0,0,0,0)')
        context.globalAlpha = alpha
        context.fillStyle = gradient
        context.beginPath()
        context.arc(x, y, radius, 0, Math.PI * 2)
        context.fill()
      }
      context.restore()
    }
    const latest = getCurrentDocument()
    const latestLayer = latest.layers[layerId]
    if (latestLayer?.type !== 'image' || latestLayer.assetId !== layer.assetId || latest.assets[layer.assetId] !== asset) return
    const assetId = `${layerId}:brush:${Date.now()}`
    await applyPatches([
      { op: 'add', path: ['assets', assetId], value: {
        id: assetId,
        kind: 'image',
        mimeType: 'image/png',
        source: { kind: 'data', data: canvas.toDataURL('image/png') },
        width,
        height,
      } },
      { op: 'replace', path: ['layers', layerId, 'assetId'], value: assetId },
    ], 'Brush paint')
  }, [applyPatches, drawingStyle.fill, getCurrentDocument])

  /** 松手时更新选区；选区指针同时搬运选中像素（同一图层，不新建图层）。 */
  const commitSelectionMove = useCallback(async (layerId: string, offset: { x: number; y: number }, mode: 'outline' | 'pixels'): Promise<void> => {
    if (offset.x === 0 && offset.y === 0) return
    if (mode === 'pixels' && layerId) {
      const current = getCurrentDocument()
      const draftCoverage = selectionDraft?.coverage
      const confirmedCoverage = confirmedSelection?.scope === 'document' ? confirmedSelection.coverage : undefined
      const selectionMask = draftCoverage
        ? maskCanvasFromCoverage(draftCoverage)
        : confirmedCoverage
          ? maskCanvasFromCoverage(confirmedCoverage)
          : (pixelSelection?.definition ? await renderSelectionMask(current, pixelSelection.definition) : undefined)
      if (selectionMask) {
        const built = await buildMovedSelectionAsset({ document: current, layerId, selectionMask, offset })
        if (built) {
          const layer = current.layers[layerId]
          if (layer?.type !== 'image') return
          const assetId = `${layerId}:moved:${Date.now()}`
          await applyPatches([
            { op: 'add', path: ['assets', assetId], value: {
              id: assetId, kind: 'image', mimeType: 'image/png',
              source: { kind: 'data', data: built.dataUrl },
              width: built.width, height: built.height,
            } },
            { op: 'replace', path: ['layers', layerId, 'assetId'], value: assetId },
          ], 'Move selection pixels')
        }
      }
    }
    await translateSelection(offset)
  }, [applyPatches, confirmedSelection, getCurrentDocument, pixelSelection, selectionDraft, translateSelection])

  const stopPanning = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const textClick = textClickRef.current
    if (textClick && textClick.pointerId === event.pointerId) {
      textClickRef.current = null
      if (!textClick.moved) {
        const textHit = sessionStatusRef.current.state === 'ready' ? sessionStatusRef.current.engine.hitTestText?.(textClick.start)[0] : undefined
        if (textHit?.layerId) setSelection([textHit.layerId])
        else sessionStatusRef.current.state === 'ready' && sessionStatusRef.current.engine.addTextAt?.(textClick.start)
        return
      }
      // 原生 EditSelect 负责选框视觉；最终用文档矩形筛出 text 图层，避免把图片一起选中。
      const rect = {
        x: Math.min(textClick.start.x, textClick.current.x),
        y: Math.min(textClick.start.y, textClick.current.y),
        width: Math.abs(textClick.current.x - textClick.start.x),
        height: Math.abs(textClick.current.y - textClick.start.y),
      }
      const ids = Object.values(document.layers)
        .filter((layer) => layer.type === 'text' && layer.visible !== false)
        .filter((layer) => {
          const toDocument = layerToDocumentFor(document, layer.id)
          const corners = [
            toDocument({ x: 0, y: 0 }),
            toDocument({ x: layer.size.width, y: 0 }),
            toDocument({ x: 0, y: layer.size.height }),
            toDocument({ x: layer.size.width, y: layer.size.height }),
          ]
          const minX = Math.min(...corners.map((corner) => corner.x))
          const maxX = Math.max(...corners.map((corner) => corner.x))
          const minY = Math.min(...corners.map((corner) => corner.y))
          const maxY = Math.max(...corners.map((corner) => corner.y))
          return maxX >= rect.x && minX <= rect.x + rect.width && maxY >= rect.y && minY <= rect.y + rect.height
        })
        .map((layer) => layer.id)
      setSelection(ids)
      return
    }
    // 松手前先判定位移：超过 4px 视为拖动，随后补发的 click 不应改变选中。
    const moving = selectionMoveRef.current
    if (moving) {
      selectionMoveRef.current = null
      if (selectionAntsRef.current) {
        selectionAntsRef.current.style.transform = ''
        selectionAntsRef.current = null
      }
      setPreviewMoving(false)
      if (moving.layerId) sessionStatusRef.current.state === 'ready' && sessionStatusRef.current.engine.setLayerPreviewHidden?.(moving.layerId, false)
      if (selectionContentRef.current) selectionContentRef.current.style.transform = 'translate(0px, 0px)'
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      if ((moving.offset.x !== 0 || moving.offset.y !== 0) && event.type !== 'pointercancel') {
        moveCountRef.current = 0
        const startedAt = performance.now()
        void commitSelectionMove(moving.layerId, moving.offset, moving.mode).then(() => {
        })
      }
      return
    }
    const gradientPointer = gradientPointerRef.current
    if (gradientPointer && gradientPointer.pointerId === event.pointerId) {
      gradientPointerRef.current = null
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      const draft = gradientDragRef.current
      gradientDragRef.current = null
      setGradientDrag(null)
      const arm = gradientArmRef.current
      setGradientDragArm(null)
      if (!draft || !arm || event.type === 'pointercancel') return
      const bounds = event.currentTarget.getBoundingClientRect()
      const end = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
      const screenDistance = Math.hypot(end.x - draft.start.x, end.y - draft.start.y) * viewportRef.current.zoom
      if (screenDistance < 2) return
      suppressFillClickRef.current = true
      dispatchGradientDragRequest({ ...arm, start: draft.start, end })
      return
    }
    const cropDrag = cropDragRef.current
    if (cropDrag && cropDrag.pointerId === event.pointerId) {
      cropDragRef.current = null
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      if (event.type === 'pointercancel') {
        // 移动取消 ⇒ 恢复原框；绘制取消 ⇒ 清空草稿。
        setCropFrame(cropDrag.mode === 'move' ? cropDrag.frame ?? null : null)
        return
      }
      if (cropDrag.mode === 'move') return
      const bounds = event.currentTarget.getBoundingClientRect()
      const release = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
      const clampedRelease = clampCropPoint(release, document.canvas)
      if (cropAspectRatio !== null) {
        setCropFrame(constrainCropDrawToAspect({
          start: cropDrag.start,
          current: clampedRelease,
          aspect: cropAspectRatio,
          canvas: document.canvas,
        }))
        return
      }
      const raw = {
        x: Math.min(cropDrag.start.x, clampedRelease.x),
        y: Math.min(cropDrag.start.y, clampedRelease.y),
        width: Math.abs(clampedRelease.x - cropDrag.start.x),
        height: Math.abs(clampedRelease.y - cropDrag.start.y),
      }
      const next = normalizeCropRect(raw, document.canvas) ?? null
      setCropFrame(next)
      return
    }
    // CUT-05：object 框选结束 ⇒ 提示框交给 Provider（候选只进预览 draft，不写历史）。
    const objectDrag = objectDragRef.current
    if (objectDrag && objectDrag.pointerId === event.pointerId) {
      objectDragRef.current = null
      setObjectBoxDraft(null)
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      // FIX-OBJECT-RACE：`pointercancel` 表示手势被系统取消（滚动/触摸被打断/浏览器抢手势），
      // 不得据此发起候选请求；同时取消在途请求。
      if (event.type === 'pointercancel') {
        objectSelectionActions.cancel()
        return
      }
      const bounds = event.currentTarget.getBoundingClientRect()
      const release = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
      const x = Math.min(objectDrag.start.x, release.x)
      const y = Math.min(objectDrag.start.y, release.y)
      const width = Math.abs(release.x - objectDrag.start.x)
      const height = Math.abs(release.y - objectDrag.start.y)
      if (width < 2 || height < 2) {
        objectSelectionActions.run({ kind: 'point', point: objectDrag.start })
      } else {
        objectSelectionActions.run({ kind: 'box', box: { x, y, width, height } })
      }
      return
    }
    // CUT-03 Freehand：松手（含 pointercancel）⇒ 用精确松手点收笔并自动闭合。
    const lassoPointer = lassoPointerRef.current
    if (lassoPointer && lassoPointer.pointerId === event.pointerId) {
      const draft = lassoDraftRef.current
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      lassoPointerRef.current = null
      if (!draft) {
        clearLassoDraft()
        return
      }
      const bounds = event.currentTarget.getBoundingClientRect()
      const release = screenToDocument(viewportRef.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
      const snappedRelease = selectionModeRef.current === 'magnetic' ? selectionDraftController.snapMagneticPoint(release) : release
      commitLasso(finishFreehandLasso(draft.points, snappedRelease))
      return
    }
    const marqueeDrag = marqueeDragRef.current
    if (marqueeDrag && marqueeDrag.pointerId === event.pointerId) {
      marqueeDragRef.current = null
      const pending = pendingMarqueeRef.current
      pendingMarqueeRef.current = null
      // FIX8：用**松手事件坐标**重算最终矩形（不能只用最后一帧 pointermove 的缓存，
      // 否则快速拖拽/最后一帧丢失时，释放后的选区会比橡皮筋小或错位）。
      const releaseBounds = event.currentTarget.getBoundingClientRect()
      const releasePoint = screenToDocument(viewportRef.current, {
        x: event.clientX - releaseBounds.left,
        y: event.clientY - releaseBounds.top,
      })
      const dragStart = marqueeDrag.start
      const finalRect = createMarqueeDocumentRect({
        start: dragStart,
        current: releasePoint,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
      })
      updateMarqueeDraftRect(null)
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      void pending
      // FIX7：新选区只在**松手时**计算一次（拖拽中保留原选区显示）。
      const finalRectValid = Boolean(finalRect && finalRect.width > 0 && finalRect.height > 0)
      const dispatched = finalRectValid
        ? selectionDraftController.previewMarquee(finalRect!, marqueeShapeRef.current)
        : false
      setPendingMarqueeRect(dispatched && finalRect ? finalRect : null)
      /*
       * 松手即确认。
       *
       * `previewMarquee` 可能在 reducer 还没进入 preview 时把帧排进 pendingFrame 并返回 false；
       * 此时仍必须调用 confirm —— confirm 会等 pending frame flush 成 preview 后再落库。
       */
      if (finalRectValid) void selectionDraftController.confirm()
      return
    }
    const brush = brushRef.current
    if (brush && brush.pointerId === event.pointerId) {
      brushRef.current = null
      sessionStatusRef.current.state === 'ready' && sessionStatusRef.current.engine.clearMaskBrushPreview?.()
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      if (brush.target === 'normal') {
        if (brush.strokes.length > 0) void commitNormalBrush(brush.layerId, brush.strokes)
        return
      }
      if (processor && brush.strokes.length > 0) {
        const commitBrush = async (): Promise<void> => {
            setProcessorError(null)
            const currentDocument = getCurrentDocument()
            if (currentDocument.id !== document.id) return
            const layer = currentDocument.layers[brush.layerId]
            const maskAssetId = layer?.type === 'image' ? layer.mask?.assetId : undefined
            const maskAsset = maskAssetId ? currentDocument.assets[maskAssetId] : undefined
            const originalMaskAssetId = layer?.type === 'image' ? layer.mask?.originalAssetId : undefined
            const originalMaskAsset = originalMaskAssetId ? currentDocument.assets[originalMaskAssetId] : undefined
            if (layer?.type !== 'image' || !maskAsset || !layer.mask || layer.mask.enabled === false) {
              throw new ProcessorBoundaryError('target-changed', 'Mask brush target is no longer available')
            }
            await processor.initialize()
            const resolved = await new AssetResolver().resolve(maskAsset)
            const resolvedOriginal = originalMaskAsset
              ? await new AssetResolver().resolve(originalMaskAsset)
              : undefined
            const maskWidth = maskAsset.width ?? layer.size.width
            const maskHeight = maskAsset.height ?? layer.size.height
            const strokes = brush.strokes.map((stroke) => {
              const point = documentToImagePoint(layer, { x: stroke.x, y: stroke.y })
              return {
                x: point.x * maskWidth / Math.max(1, layer.size.width),
                y: point.y * maskHeight / Math.max(1, layer.size.height),
                radius: stroke.radius * Math.max(
                  maskWidth / Math.max(1, layer.size.width),
                  maskHeight / Math.max(1, layer.size.height),
                ),
                opacity: stroke.opacity,
                hardness: stroke.hardness,
                pressure: stroke.pressure,
              }
            })
            const result = await processor.brush({
              source: {
                assetId: maskAsset.id,
                blob: resolved.blob,
                width: maskAsset.width ?? layer.size.width,
                height: maskAsset.height ?? layer.size.height,
                mimeType: maskAsset.mimeType,
              },
              originalSource: resolvedOriginal && originalMaskAsset
                ? {
                    assetId: originalMaskAsset.id,
                    blob: resolvedOriginal.blob,
                    width: originalMaskAsset.width ?? layer.size.width,
                    height: originalMaskAsset.height ?? layer.size.height,
                    mimeType: originalMaskAsset.mimeType,
                  }
                : undefined,
              strokes,
              mode: maskBrushSettings.mode,
            })
            const latestDocument = getCurrentDocument()
            const latestLayer = latestDocument.id === document.id ? latestDocument.layers[brush.layerId] : undefined
            if (
              latestLayer?.type !== 'image'
              || latestLayer.mask?.id !== layer.mask.id
              || latestLayer.mask.assetId !== maskAsset.id
              || latestDocument.assets[maskAsset.id] !== maskAsset
            ) {
              throw new ProcessorBoundaryError('target-changed', 'Mask changed while the brush operation was running; result was discarded')
            }
            const patches = await createProcessorAssetPatches(maskAsset.id, result)
            const commitDocument = getCurrentDocument()
            const commitLayer = commitDocument.id === document.id ? commitDocument.layers[brush.layerId] : undefined
            if (commitLayer?.type !== 'image' || commitLayer.mask?.id !== layer.mask.id || commitDocument.assets[maskAsset.id] !== maskAsset) {
              throw new ProcessorBoundaryError('target-changed', 'Mask changed before the brush result could be committed; result was discarded')
            }
            await applyPatches(patches, `Mask brush ${maskBrushSettings.mode}`)
        }
        const queued = brushCommitQueueRef.current.then(commitBrush)
        brushCommitQueueRef.current = queued.catch(() => undefined)
        void queued.catch((error: unknown) => {
          if (error instanceof Error && error.name === 'AbortError') return
          // 归类成稳定 code（原始英文消息只进"详情"），不再把内部消息当主文案。
          setProcessorError(processorErrorNotice(error))
        })
      }
      return
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }, [applyPatches, commitNormalBrush, cropAspectRatio, document, getCurrentDocument, maskBrushSettings, processor, selection, setCropFrame, setSelection])

  const handleContextMenu = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    const point = screenToDocument(viewport, {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    })
    const targetLayerId = session.status.state === 'ready'
      ? session.status.engine.hitTest(point)[0]?.layerId
      : undefined
    if (targetLayerId && !selection.includes(targetLayerId)) setSelection([targetLayerId])
    setContextMenu({ x: event.clientX, y: event.clientY, targetLayerId })
  }, [selection, session.status, setSelection, viewport])

  /**
   * 油漆桶：点一下画布就填充。
   *
   * 之前选中该工具后在画布上点击毫无反应——必须去参数栏点按钮才生效。
   * 一个"点哪都没用"的工具等于坏的，所以这里接住点击，走与参数栏完全相同的
   * 目标解析（有选区填选区，没选区填整幅）。
   */
  /**
   * 把钢笔落点提交成一个路径形状图层。
   *
   * 少于三个点不构成面，直接丢弃——比生成一个看不见的退化形状好。
   */
  const commitPenPath = useCallback(async () => {
    const nodes = penPointsRef.current
    setPenPoints([])
    penPointsRef.current = []
    setActivePenNode(null)
    if (nodes.length < 3) return
    const bounds = nodesBounds(nodes)
    const local = nodes.map((node) => shiftNode(node, -bounds.x, -bounds.y))
    const pathData = buildPathDataFromNodes(local)
    const width = bounds.width
    const height = bounds.height
    const minX = bounds.x
    const minY = bounds.y
    /*
     * Path 模式：只留工作路径，不建图层。
     *
     * 与 Photoshop 一致——想要一条辅助构造线时，不该被迫在图层列表里多一项。
     * 工作路径是编辑器级临时状态，不进文档、不进历史、不随工程保存。
     */
    if (getPenState().mode === 'path') {
      setWorkPath({
        pathData: buildPathDataFromNodes(local),
        x: minX, y: minY, width, height,
      })
      return
    }

    const layerId = `pen-path-${Math.random().toString(36).slice(2, 10)}`
    // 前景色若与画布底色几乎同亮（默认白前景 + 白底），换成可辨认的一侧。
    const background = editorContext.document.canvas.background
    const backgroundHex = typeof background === 'string' ? background : background?.kind === 'solid' ? background.color : undefined
    const color = readableStrokeColor(getFillColors().foreground, backgroundHex)
    await editorContext.applyPatches([
      {
        op: 'add',
        path: ['layers', layerId],
        value: {
          id: layerId,
          type: 'shape',
          shape: 'path',
          pathData,
          name: t('tool.canvasforge.builtin.pen.label'),
          parentId: null,
          visible: true,
          locked: false,
          opacity: 1,
          blendMode: 'source-over',
          size: { width, height },
          transform: {
            x: minX, y: minY, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0,
            flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
          },
          /*
           * 钢笔画出的是**线**，不是色块：透明填充 + 2px 描边。
           *
           * 之前只给填充不给描边，默认前景色又是白色，在白画布上等于什么都没画
           * ——图层存在、画布空白，用户只能靠选中图层才发现它。
           */
          fill: { kind: 'solid', color: 'transparent' },
          stroke: { kind: 'solid', color },
          strokeWidth: 2,
        },
      },
      { op: 'replace', path: ['rootLayerIds'], value: [...editorContext.document.rootLayerIds, layerId] },
    ], t('tool.canvasforge.builtin.pen.label'))
  }, [editorContext, t])

  /** 把整组节点写回图层：pathData、size、transform 一起更新。 */
  const commitPathNodes = useCallback(async (layerId: string, nodes: readonly PathNode[]) => {
    const layer = editorContext.document.layers[layerId]
    if (!layer || layer.type !== 'shape') return
    /*
     * 传入的节点是**图层局部坐标**（与 pathData 同一坐标系），包围盒也是局部的。
     *
     * 图层在文档中的位置 = 原 transform + 局部包围盒左上角。
     * 之前直接把局部包围盒写进 transform.x/y，等于把图层搬到画布原点——
     * 拖动一个节点，整个形状就跳回左上角。
     */
    const bounds = nodesBounds(nodes)
    const local = nodes.map((node) => ({
      point: { x: node.point.x - bounds.x, y: node.point.y - bounds.y },
      ...(node.in ? { in: { x: node.in.x - bounds.x, y: node.in.y - bounds.y } } : {}),
      ...(node.out ? { out: { x: node.out.x - bounds.x, y: node.out.y - bounds.y } } : {}),
    }))
    await editorContext.applyPatches([
      { op: 'replace', path: ['layers', layerId, 'pathData'], value: buildPathDataFromNodes(local) },
      { op: 'replace', path: ['layers', layerId, 'size'], value: { width: bounds.width, height: bounds.height } },
      { op: 'replace', path: ['layers', layerId, 'transform', 'x'], value: layer.transform.x + bounds.x },
      { op: 'replace', path: ['layers', layerId, 'transform', 'y'], value: layer.transform.y + bounds.y },
    ], t('tool.canvasforge.builtin.pen.label'))
  }, [editorContext, t])

  const handleFillClick = useCallback(async () => {
    const prefs = getFillColors()
    /*
     * 渐变/径向由拖拽产生，不响应点击。
     *
     * 拖拽结束时浏览器会补发一次 click，若这里再填一次就会得到两个图层。
     */
    if (prefs.kind === 'gradient' || prefs.kind === 'radial') return
    const color = prefs.foreground
    const target = await resolveFillTarget(editorContext)
    if (!target.ok) {
      // 有选区但取不到蒙版时要说清楚，否则用户只会看到"点了没反应"。
      setProcessorError({
        messageKey: target.reason === 'empty-selection' ? 'editor.fill.error.emptySelection' : 'editor.fill.error.selection',
      })
      return
    }
    // 「默认」造形状，其余两种走原有的位图填充——与参数栏同一套判断。
    if (prefs.source === 'default') {
      // 渐变类型在上面已提前返回（由拖拽产生），这里只剩纯色与花纹。
      const paint = prefs.kind === 'pattern'
        ? patternPaint(color, prefs.pattern ? UPLOADED_PATTERN_ASSET_ID : undefined)
        : solidPaint(color)
      const shape = createShapeFillPatches(editorContext.document, {
        bounds: target.bounds,
        paint,
        ...(target.selectionSnapshot ? { selectionSnapshot: target.selectionSnapshot } : {}),
      ...(target.rectOnly ? { rectSelection: true } : {}),
      ...(target.contour ? { contour: target.contour } : {}),
        name: t('editor.fill.shapeName'),
        placement: 'foreground',
        ...(prefs.kind === 'pattern'
          ? {
              patternDataUrl: prefs.pattern?.dataUrl ?? createStripePatternDataUrl(color) ?? undefined,
              ...(prefs.pattern ? { patternSize: { width: prefs.pattern.width, height: prefs.pattern.height } } : {}),
            }
          : {}),
      })
      setProcessorError(null)
      await editorContext.applyPatches(shape.patches, t('editor.fill.historyForeground'))
      return
    }

    const result = buildSolidFillPatches(editorContext.document, target, color, prefs.source)
    if (!result.applied) {
      setProcessorError({ messageKey: 'editor.fill.error.invalid' })
      return
    }
    setProcessorError(null)
    await editorContext.applyPatches(result.patches, t(prefs.source === 'background' ? 'editor.fill.historyBackground' : 'editor.fill.historyForeground'))
  }, [editorContext, t])

  const handleClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if (activeToolId !== FILL_TOOL_ID) return
    if (suppressFillClickRef.current) { suppressFillClickRef.current = false; return }
    if (event.target instanceof HTMLElement && event.target.closest('button, input, select, [role="button"]')) return
    void handleFillClick()
  }, [activeToolId, handleFillClick])

  const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    // FILL-GRADIENT-02：拖拽渐变中的 Esc 取消（不写文档），并解除 armed。
    if (gradientPointerRef.current && (event.key === 'Escape' || event.key === 'Esc')) {
      event.preventDefault()
      gradientPointerRef.current = null
      gradientDragRef.current = null
      setGradientDrag(null)
      setGradientDragArm(null)
      return
    }
    // CUT-03 套索键盘：Enter 闭合、Backspace 撤末点、Esc 取消（均不产生历史）。
    const draft = lassoDraftRef.current
    if ((selectionModeRef.current === 'polygonal' || selectionModeRef.current === 'magnetic') && draft) {
      if (event.key === 'Enter') {
        event.preventDefault()
        closeLasso()
        return
      }
      if (event.key === 'Backspace') {
        event.preventDefault()
        const points = draft.points.slice(0, -1)
        if (points.length === 0) {
          cancelLasso()
          return
        }
        lassoDraftRef.current = { points, hover: draft.hover }
        setLassoDraft(lassoDraftRef.current)
        return
      }
    }
    if ((event.key === 'Escape' || event.key === 'Esc') && draft) {
      event.preventDefault()
      cancelLasso()
      return
    }
    if (event.key === '0') {
      event.preventDefault()
      fit()
    } else if (event.key === '1') {
      event.preventDefault()
      zoomAroundCenter(1)
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault()
      zoomAroundCenter(viewport.zoom * 1.25)
    } else if (event.key === '-') {
      event.preventDefault()
      zoomAroundCenter(viewport.zoom / 1.25)
    }
  }, [cancelLasso, closeLasso, fit, viewport.zoom, zoomAroundCenter])

  const status = session.status
  const container = containerRef.current

  // FIX5b：只有"当前 token 的新鲜覆盖度"才允许绘制覆盖层；计算中继续显示指示框。
  const coverageFresh = selectionDraft.coverageValidity === 'fresh'
    && selectionDraft.coverageToken === selectionDraft.computeToken
  // 拖拽中的指示框只来自实时拖拽矩形；松手后的等待框单独渲染为 `selection-ants-pending`。
  const indicatorRect = marqueeDraftRect
  const overlaySuppressed = marqueeDraftRect !== null || !coverageFresh

  // 新鲜覆盖度就绪（或选区被取消/清空）后撤掉等待中的虚线框；
  // 计算失败或处理器尚未就绪时**保留**，让用户始终看得到自己画出的选区。
  useEffect(() => {
    if (!pendingMarqueeRect) return
    if (coverageFresh || selectionDraft.status === 'idle') setPendingMarqueeRect(null)
  }, [pendingMarqueeRect, coverageFresh, selectionDraft.status])
  // CUT-07-FILL-01：已确认选区在 draft 结束后仍显示 ants（填充/其它文档补丁不应让选区"看起来消失"）。
  const confirmedDocumentRect = useMemo(() => {
    if (!confirmedSelection) return null
    if (confirmedSelection.scope === 'document') {
      // 文档级选区的像素空间 = 文档像素空间（1:1），不需要图层框映射。
      const bounds = coveragePixelBounds(confirmedSelection.coverage, SELECTION_BOUNDARY_COVERAGE_THRESHOLD)
      return bounds ?? null
    }
    return coverageDocumentRect(document, confirmedSelection.layerId, confirmedSelection.coverage, SELECTION_BOUNDARY_COVERAGE_THRESHOLD) ?? null
  }, [confirmedSelection, document])
  const confirmedAntsRect = confirmedDocumentRect
    ? {
        x: viewport.pan.x + confirmedDocumentRect.x * viewport.zoom,
        y: viewport.pan.y + confirmedDocumentRect.y * viewport.zoom,
        width: Math.max(1, confirmedDocumentRect.width * viewport.zoom),
        height: Math.max(1, confirmedDocumentRect.height * viewport.zoom),
      }
    : null
  /*
   * 图层被删或换了文档：停掉那些已经不存在的播放实例。
   * 播放本身不依赖选中，只能靠这里收尾，否则 canvas 会一直挂在内存里。
   */
  useEffect(() => {
    pruneApngPlayback(new Set(Object.keys(document.layers)))
  }, [document.layers])

  const savedTrim = readTrim(document)
  return (
    <div
      className="canvasforge-canvas-viewport"
      data-canvasforge-region="canvas-viewport"
      data-canvasforge-active-tool={activeToolId}
      data-canvasforge-viewport={`${viewport.zoom},${viewport.pan.x},${viewport.pan.y}`}
      data-canvasforge-document-size={`${document.canvas.width}x${document.canvas.height}`}
      data-canvasforge-selection-count={selection.length}
      data-canvasforge-selection-preview-ready={selectionPreview ? 'true' : 'false'}
      data-canvasforge-selection-preview-moving={previewMoving ? 'true' : 'false'}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      // WebKit 在 macOS 上按住 Option 拖拽会尝试发起**原生拖放**（canvas 被当作可拖拽对象），
      // 一旦开始，pointermove 就不再派发给页面 —— Marquee 的 Alt 从中心绘制会完全收不到移动。
      onDragStart={(event) => event.preventDefault()}
      onPointerMove={handlePointerMove}
      onPointerUp={stopPanning}
      onPointerCancel={stopPanning}
      onClick={handleClick}
      onDoubleClick={(event) => {
        // CUT-03：Polygonal 双击闭合（草稿存在时优先，不再触发文本编辑）。
        if (selectionModeRef.current === 'polygonal' && lassoDraftRef.current) {
          event.preventDefault()
          closeLasso()
          return
        }
        if (session.status.state !== 'ready') return
        const bounds = event.currentTarget.getBoundingClientRect()
        const point = screenToDocument(viewportRef.current, {
          x: event.clientX - bounds.left,
          y: event.clientY - bounds.top,
        })
        const hit = session.status.engine.hitTestText?.(point)[0] ?? session.status.engine.hitTest(point)[0]
        if (hit?.layerId && document.layers[hit.layerId]?.type === 'text') {
          // Delegate editing UI and text behavior to Leafer's official
          // TextEditor through its native Editor API.
          session.status.engine.openTextEditor?.(hit.layerId)
        }
      }}
      onContextMenuCapture={handleContextMenu}
    >
      <BackdropCheckerboard
        visible={backgroundPreview === 'transparent'}
        viewport={viewport}
        canvas={document.canvas}
      />
      <BackdropCustom mode={backgroundPreview} options={backgroundPreviewOptions} viewport={viewport} canvas={document.canvas} />
      <div className="canvasforge-canvas-container" ref={containerRef} />
      {selectionPreview && previewMoving && (
        <>
          <img
            className="canvasforge-selection-move-preview"
            src={selectionPreview.base}
            alt=""
            draggable={false}
            style={{ left: viewport.pan.x, top: viewport.pan.y, width: document.canvas.width * viewport.zoom, height: document.canvas.height * viewport.zoom }}
          />
          <img
            ref={selectionContentRef}
            className="canvasforge-selection-move-preview"
            src={selectionPreview.content}
            alt=""
            draggable={false}
            style={{ left: viewport.pan.x, top: viewport.pan.y, width: document.canvas.width * viewport.zoom, height: document.canvas.height * viewport.zoom }}
          />
        </>
      )}
      {/*
        选中单个图片图层时，直接在它上面播放 APNG。
        覆盖层本身不接收指针（交给画布），只有悬停时出现的控制栏可点。
      */}
      {selection.length === 1 && (() => {
        const onlyLayer = document.layers[selection[0]!]
        if (!onlyLayer || onlyLayer.type !== 'image') return null
        const bounds = getLayerBounds(document, onlyLayer.id)
        if (!bounds) return null
        return (
          <ApngCanvasPlayer
            key={onlyLayer.assetId}
            document={document}
            layerId={onlyLayer.id}
            viewport={viewport}
            bounds={bounds}
          />
        )
      })()}
      {selectionRefineSession && <SelectionRefineOverlay key={selectionRefineSession.token} session={selectionRefineSession} />}
      {/* 主画布的魔法笔刷 / 边缘精修：与遮罩编辑器同一套涂抹层，写回当前图层的蒙版。 */}
      <MainMaskBrushOverlay
        document={document}
        layerId={selection.length === 1 ? selection[0]! : null}
        activeToolId={activeToolId ?? null}
        processor={processor ?? null}
        applyPatches={applyPatches}
      />
      {/* WARP-02：网格叠层。只有存在草稿时渲染，且只在自己命中控制点时吞指针事件。 */}
      {/* TEX-01：贴图预览叠层。plane 与 quad 共用同一套绘制，避免"只有某个模式有预览"。 */}
      {textureSession.status === 'editing' && textureSession.draft && (
        <TextureQuadOverlay
          quad={textureSession.draft.projection === 'quad'
            ? (textureSession.draft.quad ?? planeToQuad(textureSession.draft))
            : planeToQuad(textureSession.draft)}
          viewport={viewport}
          mode={textureSession.draft.projection}
          definition={textureSession.draft}
          textureImage={texturePreviewImage}
          layerToDocument={textureLayerToDocument}
          documentToLayer={textureDocumentToLayer}
          onChangePlane={(patch) => {
            const plane = textureSession.draft?.plane
            if (!plane) return
            // 会话只有整份 `setPlane`：把拖拽产生的那一项合并进现有参数。
            dispatchTexture({
              type: 'setPlane',
              plane: {
                offset: patch.offset ?? plane.offset,
                scale: patch.scale ?? plane.scale,
                rotation: patch.rotation ?? plane.rotation,
              },
            })
          }}
          onMoveCorner={(corner, position) => {
            // 只有 quad 模式的手柄可拖；plane 的角是推导的，拖它没有对应参数。
            if (textureSession.draft?.projection !== 'quad') return
            // 只改草稿：自交等非法几何由 reducer 拒绝，不会写入。
            dispatchTexture({ type: 'moveQuadCorner', corner, position })
          }}
          onMoveMeshPoint={(index, position) => {
            dispatchTexture({ type: 'moveMeshPoint', index, position })
          }}
          onMoveQuadAll={(quad) => {
            // 整体平移：一次替换四角，避免逐角的中间态被校验拒绝。
            dispatchTexture({ type: 'setQuad', quad })
          }}
        />
      )}
      {warpSession.status === 'editing' && warpSession.draft && (
        <WarpOverlay
          definition={warpSession.draft}
          viewport={viewport}
          sourceImage={warpSourceImage}
          layerToDocument={warpLayerToDocument}
          activeHandleId={warpControlId}
          onSelectControl={(handle) => setWarpControlId(handle.id)}
          onMoveControl={(handle, next) => {
            // 只改草稿：不写主 History，也不碰图层 transform。
            dispatchWarp({ type: 'moveControlPoint', pointId: handle.id, position: next })
          }}
        />
      )}
      {confirmedAntsRect && !selectionDraft.coverage && pendingMarqueeRect === null && (
        <SelectionAnts region="selection-ants" rect={confirmedAntsRect} shape={marqueeShape} documentRect={confirmedDocumentRect ?? undefined} />
      )}
      {objectBoxDraft && objectBoxDraft.width * viewport.zoom >= 2 && objectBoxDraft.height * viewport.zoom >= 2 && (
        <div
          className="canvasforge-marquee-draft"
          data-canvasforge-region="object-box-draft"
          aria-hidden="true"
          style={{
            left: viewport.pan.x + objectBoxDraft.x * viewport.zoom,
            top: viewport.pan.y + objectBoxDraft.y * viewport.zoom,
            width: objectBoxDraft.width * viewport.zoom,
            height: objectBoxDraft.height * viewport.zoom,
          }}
        />
      )}
      {indicatorRect && indicatorRect.width * viewport.zoom >= 2 && indicatorRect.height * viewport.zoom >= 2 && (
        <div
          className="canvasforge-marquee-draft"
          data-canvasforge-region="marquee-draft"
          data-marquee-shape={marqueeShape}
          aria-hidden="true"
          style={{
            left: viewport.pan.x + indicatorRect.x * viewport.zoom,
            top: viewport.pan.y + indicatorRect.y * viewport.zoom,
            width: indicatorRect.width * viewport.zoom,
            height: indicatorRect.height * viewport.zoom,
            borderRadius: marqueeShape === 'ellipse' ? '50%' : undefined,
          }}
        />
      )}
      {/* CUT-04：Magic Wand 计算进度（时间片分块次数可观测；大图期间 UI 不冻结）。 */}
      {wandProgress && (
        <div
          className="canvasforge-wand-status"
          data-canvasforge-region="wand-status"
          data-wand-phase={wandProgress.phase}
          data-wand-chunks={wandProgress.chunks}
          aria-hidden="true"
        />
      )}
      {/* FILL-GRADIENT-02：拖拽渐变的虚线预览（文档坐标 → 视口局部坐标）。 */}
      {gradientDrag && gradientArm && (() => {
        const from = documentPointToScreen(gradientDrag.start)
        const to = documentPointToScreen(gradientDrag.end)
        return (
          <svg className="canvasforge-gradient-drag-line" data-canvasforge-gradient-drag-line data-canvasforge-gradient-drag-kind={gradientArm.kind} aria-hidden="true">
            <line className="canvasforge-gradient-drag-line-line" x1={from.x} y1={from.y} x2={to.x} y2={to.y} />
            <circle className="canvasforge-gradient-drag-line-endpoint" cx={from.x} cy={from.y} r={4} />
            <circle className="canvasforge-gradient-drag-line-endpoint" cx={to.x} cy={to.y} r={4} />
          </svg>
        )
      })()}
      {/* CUT-03：矢量草稿的边预览（首点→各点折线 + 悬停点），闭合前不产生覆盖度、不入历史。 */}
      {lassoDraft && lassoDraft.points.length > 0 && (
        <svg
          className="canvasforge-lasso-draft"
          data-canvasforge-region="lasso-draft"
          data-lasso-mode={selectionMode}
          data-lasso-point-count={lassoDraft.points.length}
          aria-hidden="true"
        >
          <polyline
            className="canvasforge-lasso-draft-line"
            points={lassoDraft.points.map((point) => {
              const screen = documentPointToScreen(point)
              return `${screen.x},${screen.y}`
            }).join(' ')}
          />
          {selectionMode === 'polygonal' && lassoDraft.hover && lassoDraft.points.length > 0 && (() => {
            const last = lassoDraft.points[lassoDraft.points.length - 1]!
            const from = documentPointToScreen(last)
            const to = documentPointToScreen(lassoDraft.hover)
            return <line className="canvasforge-lasso-draft-hover" x1={from.x} y1={from.y} x2={to.x} y2={to.y} />
          })()}
          <circle
            className="canvasforge-lasso-draft-start"
            cx={documentPointToScreen(lassoDraft.points[0]!).x}
            cy={documentPointToScreen(lassoDraft.points[0]!).y}
            r={4}
          />
        </svg>
      )}
      {/* FIX6b：松手后即使覆盖度尚未（或无法）就绪，也先用虚线框显示最终选区，
          避免"拖了但什么都没出现"；覆盖度就绪后由覆盖层接管。 */}
      {!coverageFresh && pendingMarqueeRect && pendingMarqueeRect.width * viewport.zoom >= 2 && pendingMarqueeRect.height * viewport.zoom >= 2 && (
        <SelectionAnts
          region="selection-ants-pending"
          shape={marqueeShape}
          documentRect={pendingMarqueeRect}
          rect={{
            x: viewport.pan.x + pendingMarqueeRect.x * viewport.zoom,
            y: viewport.pan.y + pendingMarqueeRect.y * viewport.zoom,
            width: Math.max(1, pendingMarqueeRect.width * viewport.zoom),
            height: Math.max(1, pendingMarqueeRect.height * viewport.zoom),
          }}
        />
      )}
      {selectionDraft.coverage && pendingMarqueeRect === null && (
        <SelectionCoverageOverlay
          document={document}
          draft={selectionDraft}
          viewport={viewport}
          suppressed={false}
          shape={marqueeShape}
        />
      )}
      {eyedropperFeedback && (
        <div
          className="canvasforge-eyedropper-feedback"
          data-canvasforge-eyedropper-feedback={eyedropperFeedback.status}
          data-canvasforge-eyedropper-color={eyedropperFeedback.color ?? ''}
          data-canvasforge-eyedropper-x={eyedropperFeedback.x}
          data-canvasforge-eyedropper-y={eyedropperFeedback.y}
          style={{
            left: eyedropperFeedback.x,
            top: eyedropperFeedback.y,
            ...(eyedropperFeedback.status === 'sampled' && eyedropperFeedback.color
              ? { borderColor: eyedropperFeedback.color }
              : {}),
          }}
          role="status"
          aria-live="polite"
          aria-label={eyedropperFeedback.status === 'sampling'
            ? t('tool.canvasforge.builtin.eyedropper.sampling')
            : eyedropperFeedback.status === 'sampled'
              ? `${t('tool.canvasforge.builtin.eyedropper.sampled')} ${eyedropperFeedback.color ?? ''}`
              : t('tool.canvasforge.builtin.eyedropper.failed')}
        >
          <span className="canvasforge-eyedropper-feedback-label">
            {eyedropperFeedback.status === 'sampling'
              ? t('tool.canvasforge.builtin.eyedropper.sampling')
              : eyedropperFeedback.status === 'sampled'
                ? `${t('tool.canvasforge.builtin.eyedropper.sampled')} ${eyedropperFeedback.color ?? ''}`
                : t('tool.canvasforge.builtin.eyedropper.failed')}
          </span>
        </div>
      )}
      <Guides viewport={viewport} document={document} />
      {penState.workPath && (
        <svg className="canvasforge-work-path" aria-hidden="true">
          <g transform={`translate(${documentToScreen(viewport, { x: penState.workPath.x, y: penState.workPath.y }).x} ${documentToScreen(viewport, { x: penState.workPath.x, y: penState.workPath.y }).y}) scale(${viewport.zoom})`}>
            <path d={penState.workPath.pathData} fill="none" stroke="#4b9cff" strokeWidth={1.5 / viewport.zoom} />
          </g>
        </svg>
      )}
      {editablePath && (
        <svg className="canvasforge-path-nodes" aria-hidden="true">
          {(() => {
            const nodes = parsePathNodes(editablePath.pathData)
            const origin = { x: editablePath.transform.x, y: editablePath.transform.y }
            const toScreen = (point: { x: number; y: number }) => documentToScreen(viewport, { x: origin.x + point.x, y: origin.y + point.y })
            const startDrag = (onMove: (documentPoint: { x: number; y: number }) => void) => (event: React.PointerEvent<SVGElement>) => {
              event.preventDefault()
              event.stopPropagation()
              const svg = event.currentTarget.ownerSVGElement
              const rect = svg?.getBoundingClientRect()
              if (!rect) return
              const move = (moveEvent: PointerEvent) => {
                onMove(screenToDocument(viewportRef.current, { x: moveEvent.clientX - rect.left, y: moveEvent.clientY - rect.top }))
              }
              const finish = () => {
                window.removeEventListener('pointermove', move)
                window.removeEventListener('pointerup', finish)
              }
              window.addEventListener('pointermove', move)
              window.addEventListener('pointerup', finish)
            }
            return (
              <>
                {/* 段中点：仅在“添加”模式显示；点击在曲线段中点插入节点。 */}
                {penState.nodeMode === 'add' && nodes.map((node, index) => {
                  const next = nodes[(index + 1) % nodes.length]
                  if (!next) return null
                  const from = toScreen(node.point)
                  const to = toScreen(next.point)
                  const midX = (from.x + to.x) / 2
                  const midY = (from.y + to.y) / 2
                  return (
                    <g key={`mid-${index}`} data-canvasforge-path-insert={index} style={{ cursor: 'copy' }}
                      onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); void commitPathNodes(editablePath.id, insertNodeAt(nodes, index)) }}>
                      <circle cx={midX} cy={midY} r="6" fill="transparent" />
                      <path d={`M${midX - 3} ${midY} H${midX + 3} M${midX} ${midY - 3} V${midY + 3}`} stroke="#4b9cff" strokeWidth="1.25" />
                    </g>
                  )
                })}
                {/* 控制柄：与节点连一条线，单独拖动只改这一侧；激活的节点即使没有柄也显示默认摇臂。 */}
                {nodes.map((node, index) => {
                  const active = activePathNode === index
                  const defaults = active ? defaultNodeHandles(nodes, index) : undefined
                  return (['in', 'out'] as const).map((side) => {
                    const stored = side === 'in' ? node.in : node.out
                    const control = stored ?? (side === 'in' ? defaults?.in : defaults?.out)
                    if (!control) return null
                    const anchor = toScreen(node.point)
                    const handle = toScreen(control)
                    return (
                      <g key={`ctl-${index}-${side}`}>
                        <line
                          x1={anchor.x} y1={anchor.y} x2={handle.x} y2={handle.y}
                          stroke="#4b9cff" strokeWidth="1" 
                        />
                        <circle
                          data-canvasforge-path-control={`${index}-${side}`}
                          data-canvasforge-path-control-synthetic={stored ? undefined : 'true'}
                          cx={handle.x} cy={handle.y} r="4.5"
                          fill="#ffffff" stroke="#4b9cff" strokeWidth="1.5"
                          style={{ cursor: 'move' }}
                          onPointerDown={(event) => {
                            setActivePathNode(index)
                            startDrag((documentPoint) => {
                              const nextNodes = nodes.map((item, i) => i === index
                                ? { ...item, [side]: { x: documentPoint.x - origin.x, y: documentPoint.y - origin.y } }
                                : item)
                              void commitPathNodes(editablePath.id, nextNodes)
                            })(event)
                          }}
                        />
                      </g>
                    )
                  })
                })}
                {/* 节点本体：拖动移动节点与控制柄；右键删除。 */}
                {nodes.map((node, index) => {
                  const screen = toScreen(node.point)
                  return (
                    <rect
                      key={index}
                      data-canvasforge-path-node={index}
                      x={screen.x - 4.5} y={screen.y - 4.5} width="9" height="9"
                      fill={activePathNode === index ? '#4b9cff' : 'var(--canvasforge-text)'} stroke="var(--canvasforge-surface-0)" strokeWidth="1.5"
                      style={{ cursor: penState.nodeMode === 'delete' ? 'not-allowed' : 'crosshair' }}
                      /*
                       * Alt+点击删除节点，而不是右键。
                       *
                       * 右键在画布上已经被图层菜单占用，两个「右键行为」叠在一起时
                       * 用户无法预测会得到哪一个——删点和弹菜单都是破坏性/打断性的。
                       */
                      onPointerDown={(event) => {
                        setActivePathNode(index)
                        if (event.altKey || penState.nodeMode === 'delete') {
                          event.preventDefault()
                          event.stopPropagation()
                          const next = removeNodeAt(nodes, index)
                          if (next) void commitPathNodes(editablePath.id, next)
                          return
                        }
                        startDrag((documentPoint) => {
                          const previous = nodes[index]!
                          const dx = documentPoint.x - origin.x - previous.point.x
                          const dy = documentPoint.y - origin.y - previous.point.y
                          const nextNodes = nodes.map((item, i) => (i === index ? shiftNode(item, dx, dy) : item))
                          void commitPathNodes(editablePath.id, nextNodes)
                        })(event)
                      }}
                    />
                  )
                })}
              </>
            )
          })()}
        </svg>
      )}
      {activeToolId === PEN_TOOL_ID && penPoints.length > 0 && (
        <svg className="canvasforge-pen-preview" aria-hidden="true">
          {/*
            * 实线，不是虚线。
            *
            * 虚线在编辑器里是"选区/临时框"的语言，而钢笔预览的是一条**将要被
            * 创建出来的线**——它该长得像结果本身。颜色仍沿用选区的蓝，
            * 因为"正在绘制"这件事是同一类反馈。
            */}
          <path
            d={penPreviewPath(penPoints, viewport)}
            fill="none"
            stroke="#4b9cff"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {penPoints.map((node, index) => {
            const screen = documentToScreen(viewport, node.point)
            const active = activePenNode === index
            const defaults = active ? defaultNodeHandles(penPoints, index) : undefined
            return (
              <g key={`pen-node-${index}`}>
                {(['in', 'out'] as const).map((side) => {
                  const stored = side === 'in' ? node.in : node.out
                  const control = stored ?? (side === 'in' ? defaults?.in : defaults?.out)
                  if (!control) return null
                  const handle = documentToScreen(viewport, control)
                  return (
                    <g key={side} data-canvasforge-pen-handle={`${index}-${side}`} data-canvasforge-pen-handle-synthetic={stored ? undefined : 'true'}>
                      <line x1={screen.x} y1={screen.y} x2={handle.x} y2={handle.y} stroke="#4b9cff" strokeWidth="1" />
                      <circle cx={handle.x} cy={handle.y} r="3.5" fill="#ffffff" stroke="#4b9cff" strokeWidth="1.25" />
                    </g>
                  )
                })}
                <rect
                  data-canvasforge-pen-node={index}
                  x={screen.x - 3.5} y={screen.y - 3.5} width="7" height="7"
                  fill={active ? '#4b9cff' : '#ffffff'} stroke="#4b9cff" strokeWidth="1.5"
                />
              </g>
            )
          })}
        </svg>
      )}
      <Rulers
        viewport={viewport}
        width={container?.clientWidth ?? 1}
        height={container?.clientHeight ?? 1}
      />
      {!trimEditing && savedTrim && (
        <TrimOverlay frame={savedTrim} viewport={viewport} />
      )}
      {activeToolId === 'canvasforge.builtin.crop' && cropFrame && (
        <CropOverlay
          frame={cropFrame}
          viewport={viewport}
          canvas={document.canvas}
          aspectRatio={cropAspectRatio}
          onFrameChange={setCropFrame}
          onCommit={(frame) => setCropFrame(normalizeCropRect(frame, document.canvas) ?? null)}
        />
      )}
      <div className="canvasforge-canvas-navigation" aria-label={t('editor.canvas.navigation')}>
        <button type="button" onClick={() => zoomAroundCenter(viewport.zoom / 1.25)}>
          −
        </button>
        {/* 点击百分比 = 回到 100%（原尺寸）。用户看到 74% 时的第一反应通常是"想回到 1:1"。 */}
        <button
          type="button"
          data-testid="canvas-zoom"
          data-canvasforge-zoom-reset
          title={t('editor.canvas.zoomReset')}
          // `zoomAroundCenter` 接收的是**目标缩放值**，不是倍数（早前传 1/zoom 得到 126%）。
          onClick={() => zoomAroundCenter(1)}
        >
          {Math.round(viewport.zoom * 100)}%
        </button>
        <button type="button" onClick={() => zoomAroundCenter(viewport.zoom * 1.25)}>
          +
        </button>
        <button type="button" onClick={fit}>{t('editor.canvas.fit')}</button>
      </div>
      {status.state === 'mounting' && (
        <div className="canvasforge-canvas-loading">{t('editor.app.loading')}</div>
      )}
      {status.state === 'error' && (
        <div className="canvasforge-canvas-error" role="alert">
          <p>{t('editor.app.loadFailed')}</p>
          <button type="button" onClick={session.retry}>
            {t('editor.app.retry')}
          </button>
        </div>
      )}
      {processorError && (
        <ProcessorErrorNotice
          notice={processorError}
          className="canvasforge-canvas-error"
          onDismiss={() => setProcessorError(null)}
        />
      )}
      {contextMenu && (
        <LayerActionsMenu
          x={contextMenu.x}
          y={contextMenu.y}
          targetLayerId={contextMenu.targetLayerId}
          config={layerMenu}
          onClose={() => setContextMenu(null)}
          // 画布右键与图层右键共用同一入口：此前这里没传回调，
          // 点「纹理贴图」只会关掉菜单、不弹选择器。
          onRequestTexture={openTexturePicker}
        />
      )}
      {/* 纹理选择器：图层右键与画布右键共用，状态在 provider 层。 */}
      {texturePickerOpen && (
        <TexturePicker
          document={document}
          onCancel={closeTexturePicker}
          onPick={(selection) => {
            closeTexturePicker()
            void applyTexturePickerSelection(selection)
          }}
        />
      )}
    </div>
  )
}

function getPointerPressure(event: React.PointerEvent<HTMLDivElement>): number | undefined {
  // Mouse pressure is browser-dependent and commonly reports a synthetic
  // 0.5. Only trust pressure from pen/touch hardware; mouse strokes retain
  // the configured brush opacity and radius.
  if (event.pointerType !== 'pen' && event.pointerType !== 'touch') return undefined
  if (!Number.isFinite(event.pressure) || event.pressure <= 0) return undefined
  return Math.min(1, Math.max(0, event.pressure))
}

/**
 * Convert a document-space brush point into the selected image's local
 * coordinate system. The Leafer scene currently projects image x/y as the
 * local top-left, so mirror that transform here before scaling to asset
 * pixels. Keeping this conversion next to the Rust request prevents screen
 * pan/zoom offsets from leaking into Mask coordinates.
 */
function documentToImagePoint(
  layer: Extract<EditorDocument['layers'][string], { type: 'image' }>,
  point: Point,
): Point {
  const dx = point.x - layer.transform.x
  const dy = point.y - layer.transform.y
  const radians = -layer.transform.rotation * Math.PI / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const scaleX = Math.abs(layer.transform.scaleX) || 1
  const scaleY = Math.abs(layer.transform.scaleY) || 1
  return {
    x: (dx * cos - dy * sin) / scaleX,
    y: (dx * sin + dy * cos) / scaleY,
  }
}

interface LayerBounds {
  left: number
  top: number
  right: number
  bottom: number
}

function getLayerBounds(document: EditorDocument, layerId: string): LayerBounds | undefined {
  const layer = document.layers[layerId]
  if (!layer || layer.visible === false) return undefined
  if (layer.type === 'group') {
    const children = layer.childIds.map((id) => getLayerBounds(document, id)).filter((value): value is LayerBounds => value !== undefined)
    if (children.length === 0) return undefined
    return children.reduce((current, value) => ({
      left: Math.min(current.left, value.left),
      top: Math.min(current.top, value.top),
      right: Math.max(current.right, value.right),
      bottom: Math.max(current.bottom, value.bottom),
    }))
  }
  if (layer.type === 'text') {
    const fontSize = Math.max(1, layer.fontSize * Math.abs(layer.transform.scaleY))
    const width = Math.abs(layer.size.width * layer.transform.scaleX)
    // PhotoCraft's text command positions its baseline at transform.y while
    // the canonical layer size is a layout box. Match the visible glyph box
    // so the selection does not sit below the rendered text.
    return rotatedBounds(
      layer.transform.x,
      layer.transform.y,
      width,
      fontSize,
      layer.transform.rotation,
      { top: -fontSize * 0.8, bottom: fontSize * 0.2 },
      {
        x: width * layer.transform.pivot.x,
        y: layer.size.height * Math.abs(layer.transform.scaleY) * layer.transform.pivot.y,
      },
    )
  }
  const width = Math.abs(layer.size.width * layer.transform.scaleX)
  const height = Math.abs(layer.size.height * layer.transform.scaleY)
  return rotatedBounds(
    layer.transform.x,
    layer.transform.y,
    width,
    height,
    layer.transform.rotation,
    undefined,
    {
      x: width * layer.transform.pivot.x,
      y: height * layer.transform.pivot.y,
    },
  )
}

function rotatedBounds(
  x: number,
  y: number,
  width: number,
  height: number,
  rotation: number,
  offsets?: { top: number; bottom: number },
  pivot = { x: 0, y: 0 },
): LayerBounds {
  const top = offsets?.top ?? 0
  const bottom = offsets?.bottom ?? height
  const radians = rotation * Math.PI / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const pivotX = pivot.x
  const pivotY = pivot.y
  const corners = [
    { x: 0, y: top },
    { x: width, y: top },
    { x: width, y: bottom },
    { x: 0, y: bottom },
  ].map((corner) => ({
    x: x + pivotX + (corner.x - pivotX) * cos - (corner.y - pivotY) * sin,
    y: y + pivotY + (corner.x - pivotX) * sin + (corner.y - pivotY) * cos,
  }))
  return {
    left: Math.min(...corners.map((corner) => corner.x)),
    top: Math.min(...corners.map((corner) => corner.y)),
    right: Math.max(...corners.map((corner) => corner.x)),
    bottom: Math.max(...corners.map((corner) => corner.y)),
  }
}

/** 把节点（含控制点）整体平移。 */
function shiftNode(node: PathNode, dx: number, dy: number): PathNode {
  return {
    point: { x: node.point.x + dx, y: node.point.y + dy },
    ...(node.in ? { in: { x: node.in.x + dx, y: node.in.y + dy } } : {}),
    ...(node.out ? { out: { x: node.out.x + dx, y: node.out.y + dy } } : {}),
  }
}

/**
 * 钢笔预览的屏幕坐标路径。
 *
 * 与 `buildPathDataFromNodes` 同样输出 M/L/C，但**不闭合**：画到一半时
 * 最后一笔还没连回起点，补一个 Z 会让预览多出一条不存在的边。
 */
function penPreviewPath(nodes: readonly PathNode[], viewport: ViewportState): string {
  if (nodes.length === 0) return ''
  const toScreen = (point: { x: number; y: number }): { x: number; y: number } => documentToScreen(viewport, point)
  const first = toScreen(nodes[0]!.point)
  let d = `M${first.x} ${first.y}`
  for (let index = 1; index < nodes.length; index += 1) {
    const from = nodes[index - 1]!
    const to = nodes[index]!
    if (from.out || to.in) {
      const c1 = toScreen(from.out ?? from.point)
      const c2 = toScreen(to.in ?? to.point)
      const end = toScreen(to.point)
      d += ` C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`
    } else {
      const end = toScreen(to.point)
      d += ` L${end.x} ${end.y}`
    }
  }
  return d
}
