import type { AlignmentBounds, EditorDocument, EditorLayer, LayerMask, Unregister } from '../../core/index.js'
import { resolveDocumentAssetUrl } from '../../core/assets/local-assets.js'
import { fontWeightOf } from '../../core/document/types.js'
import { DEFAULT_BACKGROUND_PREVIEW, type BackgroundPreviewMode } from '../types.js'
import { resolveBackgroundPreviewFill } from '../background-preview.js'
import {
  calculateAlignmentGuides,
  clampSkew,
  constrainTransform,
  finiteAngle,
  isLayerEffectivelyLocked,
  isLayerEffectivelyVisible,
  toCanvasBlendMode,
  unionAlignmentBounds,
} from '../../core/index.js'
import type {
  CanvasSize,
  DocumentPatch,
  EngineEventMap,
  ExportOptions,
  HitTestResult,
  Point,
  ViewportState,
} from '../types.js'
import type { EditorRendererAdapter } from '../renderer-adapter.js'
import type { DrawingStyle, LeaferDrawingTool, MaskBrushStyle } from '../renderer-adapter.js'
import { DEFAULT_RESIZE_MODE, type ResizeMode } from './resize-mode.js'
import { maskBrushPreviewStrokeWidth } from './mask-brush-preview.js'
import { createVectorMaskDataUrl, createVectorMaskedLayerDataUrl, escapeSvg, paintColor, paintToLeaferFill, svgNumber } from './vector-mask-svg.js'
import { invertAffine2D, layerDocumentMatrix, multiplyAffine2D } from '../../react/selection/mask-projection.js'
import { resolveClippingBase } from '../../react/clipping/clipping.js'

export interface LeaferCanvasBridge extends EditorRendererAdapter {}

type LeaferNative = Record<string, any>

/** 视口缩放范围（与 React 侧 `canvas-navigation.ts` 保持一致）。 */
const VIEWPORT_MIN_ZOOM = 0.05
const VIEWPORT_MAX_ZOOM = 32

/** 遮罩画笔预览描边色（与 Rust/WASM 侧模式语义一一对应）。 */
const MASK_BRUSH_PREVIEW_COLOR: Record<MaskBrushStyle['mode'], string> = {
  paint: '#32cd79',
  erase: '#4D9FFF',
  restore: '#4D9FFF',
  refine: '#F6B73C',
}

export function createBrowserLeaferCanvasBridge(): LeaferCanvasBridge {
  return new BrowserLeaferCanvasBridge()
}

/** 方向键连发（burst）收尾的兜底超时：keyup 丢失时最多再等这么久就提交。 */
/** 参与 burst 合并的物理按键。 */
const ARROW_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'])

class BrowserLeaferCanvasBridge implements LeaferCanvasBridge {
  private leafer: LeaferNative | undefined
  private tree: LeaferNative | undefined
  private ground: LeaferNative | undefined
  private sky: LeaferNative | undefined
  private editor: LeaferNative | undefined
  private brushPen: LeaferNative | undefined
  private drawingPreview: LeaferNative | undefined
  private drawingBounds: LeaferNative | undefined
  private drawingTool: LeaferDrawingTool = null
  private textPointerDrag: { layerId: string; object: LeaferNative; startX: number; startY: number; pointerX: number; pointerY: number } | undefined
  private textTapConsumed = false
  /** 当前工具独占指针（选区/裁切/取色等），此时图层不可拖动。 */
  private toolOwnsPointer = false
  private drawingStyle: DrawingStyle = { fill: '#e0523d', stroke: '#333333', strokeWidth: 0, fontSize: 24 }
  private drawingId = 0
  private container: HTMLElement | undefined
  private document: EditorDocument | undefined
  private viewport: ViewportState = { zoom: 1, pan: { x: 0, y: 0 } }
  private readonly objectsByLayerId = new Map<string, LeaferNative>()
  /** 带原生遮罩的图层：外层是命中/变换容器，这里存真正承载填充/文字的图元。 */
  private readonly visualObjectsByLayerId = new Map<string, LeaferNative>()
  /** 文字的内部编辑器目标（可能是被遮罩包住的 Text）。 */
  private readonly textEditorTargets = new Map<string, LeaferNative>()
  /** 原始遮罩 → 反相遮罩 data URL（按资产对象身份失效）。 */
  private readonly invertedMaskCache = new WeakMap<object, Map<string, string>>()
  /** linked vector mask 的“源→目标本地”相对矩阵；目标移动时保持相对关系。 */
  private readonly maskRelativeCache = new Map<string, { source: ReturnType<typeof layerDocumentMatrix>; relative: ReturnType<typeof layerDocumentMatrix> }>()
  /** 作为 vector mask 源、需要从主画布隐藏的图层。 */
  private maskSourceLayerIds = new Set<string>()
  /** 作为 clipping base 的图层：命中/拖动由裁剪组的透明命中面接管。 */
  private clippingBaseLayerIds = new Set<string>()
  /** 图像解码缓存：同一 URL 只 decode 一次（遮罩/反相遮罩会反复用到）。 */
  private readonly imageCache = new Map<string, Promise<HTMLImageElement>>()
  private readonly layerPreviewSources = new Map<string, string>()
  /** 正在逐帧播放的图层 → 它的离屏 canvas。 */
  private readonly frameCanvases = new Map<string, HTMLCanvasElement>()
  /** 播放期间临时隐藏的图层：不进文档，只在渲染时压制。 */
  private readonly playbackHiddenLayers = new Set<string>()
  private readonly previewHiddenLayers = new Set<string>()
  private readonly layerMaskPreviewSources = new Map<string, string>()
  private alignmentGuideObjects: LeaferNative[] = []
  private selectedLayerIds: string[] = []
  private suppressEditorSelection = false
  private backgroundPreview: BackgroundPreviewMode = DEFAULT_BACKGROUND_PREVIEW
  private backgroundObject: LeaferNative | undefined
  /** 文档画板：页面背景 + 画布范围裁剪都由 Leafer 原生 Frame 负责。 */
  private frame: LeaferNative | undefined
  private renderFrame: number | null = null
  private renderNeedsEditorUpdate = false
  private renderNeedsForce = false
  private nativeInteractionActive = false
  /**
   * 方向键 burst 状态（ARROW-REPEAT-01）：
   * - `arrowKeyHeld`：物理按键是否仍按着（keydown 期间为真，keyup/失焦/其它按键清掉）。
   * - `nonPointerBurstOpen`：当前是否有一条**未提交**的无指针变换待收尾。
   */
  private arrowKeyHeld = false
  private nonPointerBurstOpen = false
  /** burst 收尾进行中（重入守卫，见 `flushNonPointerBurst`）。 */
  private committingBurst = false
  /** 正在应用文档补丁（Undo/Redo/外部命令）；期间的 editor.move 不是用户手势。 */
  private applyingPatches = false
  private burstLifecycle: {
    document: Document
    view: Window
    onKeyDown: (event: KeyboardEvent) => void
    onKeyUp: (event: KeyboardEvent) => void
    onBlur: () => void
    onPointerDown: () => void
  } | undefined
  private groupPointerDrag: {
    groupId: string
    groupObject: LeaferNative
    childObject: LeaferNative
    childX: number
    childY: number
    groupX: number
    groupY: number
    pointerX: number
    pointerY: number
  } | undefined
  private interactionMode: 'select' | 'mask-brush' | 'pan' = 'select'
  private maskBrushStyle: MaskBrushStyle = { radius: 32, hardness: 0.15, opacity: 0.85, target: 'normal', mode: 'erase' }
  private readonly listeners = new Map<keyof EngineEventMap, Set<(payload: unknown) => void>>()
  private resizeMode: ResizeMode = DEFAULT_RESIZE_MODE

  async mount(container: HTMLElement): Promise<void> {
    if (this.leafer) return
    const [ui, editorModule, textEditorModule] = await Promise.all([
      import('leafer-ui'),
      import('@leafer-in/editor'),
      import('@leafer-in/text-editor'),
      import('@leafer-in/resize'),
      import('@leafer-in/view'),
      import('@leafer-in/viewport'),
      import('@leafer-in/export'),
    ])
    // Leafer's official inner-editor plugins expose an explicit registration
    // hook; registering its TextEditor enables the native text double-click.
    textEditorModule.TextEditor.registerInnerEditor()
    uiClasses = ui
    editorClasses = editorModule
    this.container = container
    // Keep document content, background and editor controls in separate
    // Leafer layers. This composition model keeps the Editor selector out of
    // document hit testing and stops it from being recreated when the
    // document is replaced.
    this.leafer = new ui.App({
      view: container,
      ground: { type: 'draw' },
      // 视口交互全部交给 Leafer 自带的 design 视口（滚轮缩放/平移、空格/中键拖拽、
      // 双指捏合）。原来的 React 视口只是把同一套手势又实现了一遍；现在只通过
      // `move` / `zoom` 事件把结果回写给 React 覆盖层。
      tree: { type: 'design', zoom: { min: VIEWPORT_MIN_ZOOM, max: VIEWPORT_MAX_ZOOM }, wheel: { zoomSpeed: 0.1 } },
      sky: { type: 'draw' },
    })
    this.ground = this.leafer.ground
    this.tree = this.leafer.tree
    this.sky = this.leafer.sky
    this.bindViewportEvents()
    // Leafer's resize plugin supports `editSize: 'size'`: the native selector
    // updates width/height (and Text reflows at its current font size) instead
    // of applying transform scale. `scale` is an explicit, persistent mode
    // driven through `setResizeMode()` (Shift+Z in the UI); Alt stays untouched
    // so it keeps its single official meaning ("scale around the center").
    // The shortcut itself lives in the React layer, which owns the active
    // keyboard scope and therefore never toggles a nested (mask editor) engine
    // together with the foreground workspace.
    // 视口由 Leafer 原生接管；Editor 只负责对象选择/变换，不要再把 wheel 关掉
    // （`IEditorConfig` 也没有 `wheel` 字段，旧写法是空操作）。
    this.editor = new editorModule.Editor({ editSize: DEFAULT_RESIZE_MODE, boxSelect: true })
    this.requireSky().add(this.editor)
    // Leafer's Pen is the live interaction layer. Rust/WASM only receives
    // the committed points after drag.end. Pen 挂在 sky 层，而 sky **不在**
    // viewport 的 zoom/pan 变换里（见 `applyViewport()`），所以 Pen 的本地坐标系是
    // **画布坐标**：点位由 `maskBrushPreviewPoint()` 用官方 API 换算，粗细要乘 zoom。
    this.brushPen = new ui.Pen({ visible: false, hittable: false, data: { canvasforgeMaskBrush: true } })
    // Pen 必须先用官方 `setStyle()` 造出 pathElement（PathCreator 的 moveTo/lineTo
    // 都写进 `pathElement.path`）。这里只建一次；每次落笔再用官方 `set()` 改描边，
    // 否则 `setStyle()` 每笔都会往 Pen 这个 Group 里 add 一个新的 Path 子对象。
    this.brushPen.setStyle?.({
      stroke: MASK_BRUSH_PREVIEW_COLOR.erase,
      strokeWidth: 2,
      strokeCap: 'round',
      strokeJoin: 'round',
      opacity: 1,
    })
    this.requireSky().add(this.brushPen)
    // Register the Editor on App as well as mounting it in sky. Leafer's
    // native EditSelect uses this application registration for marquee and
    // pointer routing; mounting the visual controls alone only supports the
    // explicit object.select path.
    this.leafer.editor = this.editor
    this.bindEditorEvents(this.editor)
    this.bindLeaferEvents(this.leafer)
    this.bindBurstLifecycle(container)
    this.resize({ width: container.clientWidth, height: container.clientHeight })
  }

  async unmount(): Promise<void> {
    if (this.renderFrame !== null) {
      cancelScheduledRender(this.renderFrame)
      this.renderFrame = null
    }
    this.unbindBurstLifecycle()
    this.listeners.clear()
    this.imageCache.clear()
    this.maskRelativeCache.clear()
    this.objectsByLayerId.clear()
    this.layerMaskPreviewSources.clear()
    this.clearAlignmentGuides()
    this.document = undefined
    this.backgroundObject = undefined
    this.frame = undefined
    this.selectedLayerIds = []
    this.interactionMode = 'select'
    this.drawingTool = null
    this.drawingPreview = undefined
    this.drawingBounds = undefined
    this.nativeInteractionActive = false
    this.groupPointerDrag = undefined
    const leafer = this.leafer
    /*
     * 先 destroy，再清引用。
     *
     * destroy() 会 clear → removeAll → 逐个节点派发事件，期间任何回到本类渲染
     * 路径的调用（applySelection / scheduleRender → requireLeafer().forceRender()）
     * 都会读到 this.leafer。若先把引用清空，那些回调就会抛
     * "Leafer canvas is not mounted"——宿主侧表现为"打开图片后控制台报错"。
     */
    leafer?.destroy()
    this.leafer = undefined
    this.tree = undefined
    this.ground = undefined
    this.sky = undefined
    this.editor = undefined
    this.brushPen = undefined
    this.container = undefined
  }

  /** CUT-07-BACKDROP-01：仅视图的背景检查；不修改文档。 */
  setBackgroundPreview(mode: BackgroundPreviewMode, _options?: import('../types.js').BackgroundPreviewOptions): void {
    this.backgroundPreview = mode
    this.applyBackgroundPreview()
  }

  private applyBackgroundPreview(): void {
    const background = this.backgroundObject
    const document = this.document
    if (!background || !document) return
    const fill = resolveBackgroundPreviewFill(this.backgroundPreview, document.canvas.background)
    // 页面画板不能靠 visible 隐藏背景：它是所有图层与裁剪的容器。
    // 透明预览 = 画板自身无填充，内容照常渲染。
    background.fill = fill.visible ? fill.fill : ''
    this.scheduleRender()
  }

  async replaceDocument(document: EditorDocument): Promise<void> {
    this.flushNonPointerBurst()
    const leafer = this.requireLeafer()
    const previousSelection = this.selectedLayerIds.filter((id) => document.layers[id])
    this.document = document
    // 反相遮罩需要先烘焙成图；vector mask 源图层要在主画布隐藏。
    await this.prepareInvertedMasks(document)
    this.collectMaskSourceLayers(document)
    this.collectClippingBases(document)
    const ground = this.requireGround()
    const tree = this.requireTree()
    const editor = this.requireEditor()
    // Detach the native selector before destroying the old scene. Keeping an
    // Editor target that points into a removed Group makes Leafer try to add a
    // destroyed branch again during the following selection update.
    editor.cancel?.()
    ground.removeAll(true)
    tree.removeAll(true)
    this.objectsByLayerId.clear()
    this.visualObjectsByLayerId.clear()
    this.textEditorTargets.clear()
    this.clearAlignmentGuides()
    const ui = requireUiClasses()
    // 页面 = Leafer 原生 Frame：默认 `overflow: hide`，画布外的图层内容由引擎裁剪，
    // 不再需要四块 DOM 遮罩。背景就是 Frame 自己的 fill。
    const frame = new ui.Frame({
      x: 0,
      y: 0,
      width: document.canvas.width,
      height: document.canvas.height,
      fill: paintColor(document.canvas.background),
      overflow: 'hide',
      draggable: false,
      selectable: false,
      data: { canvasforgePageFrame: true },
    })
    // The page belongs to document space. Putting it in ground would leave the
    // page fixed at the viewport's top-left because Leafer's viewport transform
    // applies to tree/sky, not ground.
    tree.add(frame)
    this.frame = frame
    this.backgroundObject = frame
    this.applyBackgroundPreview()
    for (const object of this.projectChildren(document, document.rootLayerIds, { x: 0, y: 0 })) {
      frame.add(object)
    }
    this.applyViewport()
    leafer.forceRender()
    this.selectedLayerIds = previousSelection
    if (previousSelection.length > 0) this.setSelection(previousSelection)
  }

  async applyPatches(document: EditorDocument, patches: readonly DocumentPatch[]): Promise<boolean> {
    this.applyingPatches = true
    try {
      // 任何外部文档变更（Undo/别的命令）落地前，先把未决的方向键 burst 收尾，
      // 保证 History 顺序稳定、不会把 burst 的位移折进别人的事务。
      // 收尾一旦发生，按键态也必须结束：否则 Undo/Redo 之后的投影位移会被并进旧 burst。
      if (this.nonPointerBurstOpen) {
        this.arrowKeyHeld = false
        this.flushNonPointerBurst()
      }
      if (!this.document || patches.length === 0) return false
      // CLIP-SEMANTICS-01：clipping overlay 是文档空间烘焙的 content/base 纹理；
      // 任何 layer patch 都可能改变窗口或内容位置。增量 patch 若只移动对象会错误地
      // 把“窗口”带着走，因此有 clipping 的文档在提交时重建投影；拖动过程中由
      // pointer 手势的 DOM live canvas 逐帧绘制，松手 commit 后回到正式 overlay。
      if (Object.values(document.layers).some((layer) => layer.clipping?.enabled) && patches.some((patch) => patch.path[0] === 'layers')) {
        await this.replaceDocument(document)
        return true
      }
      // Asset replacement (for example a Rust/WASM filter result) changes the
      // image source rather than only its transform. Rebuild the affected scene
      // through the same canonical projection path instead of updating the
      // document state while leaving Leafer's old texture mounted.
      if (!patches.every((patch) => this.canApplyPatchIncrementally(document, patch))) {
        await this.replaceDocument(document)
        return true
      }

      for (const patch of patches) {
        const layerId = patch.path[0] === 'layers' && typeof patch.path[1] === 'string'
          ? patch.path[1]
          : undefined
        if (!layerId) return false
        const object = this.objectsByLayerId.get(layerId)
        const layer = document.layers[layerId]
        if (!object || !layer) return false
        // 带原生遮罩的图像：外层 Box 负责 transform/opacity，真正的图元在 visual 里。
        const visual = this.visualObjectsByLayerId.get(layerId) ?? object
        if (patch.path[2] === 'transform' && patch.op !== 'remove') {
          const transform = patch.value as EditorDocument['layers'][string]['transform']
          const parent = layer.parentId ? document.layers[layer.parentId] : undefined
          object.x = transform.x - (parent?.transform.x ?? 0)
          object.y = transform.y - (parent?.transform.y ?? 0)
          object.scaleX = transform.scaleX
          object.scaleY = transform.scaleY
          object.rotation = transform.rotation
          object.skewX = transform.skewX
          object.skewY = transform.skewY
          object.flipX = transform.flipX
          object.flipY = transform.flipY
        } else if (patch.path[2] === 'opacity' && patch.op !== 'remove') {
          object.opacity = layer.opacity
        } else if (patch.path[2] === 'strokeWidth' && patch.op !== 'remove' && layer.type === 'shape') {
          visual.strokeWidth = layer.strokeWidth ?? 0
        } else if (patch.path[2] === 'size' && patch.op !== 'remove' && layer.type !== 'group') {
          object.width = layer.size.width
          object.height = layer.size.height
        } else if (patch.path[2] === 'fill' && patch.op !== 'remove' && (layer.type === 'shape' || layer.type === 'text' || layer.type === 'background')) {
          visual.fill = paintToLeaferFill(layer.fill, (id) => resolveDocumentAssetUrl(document.assets[id])) as never
        } else if (patch.path[2] === 'stroke' && patch.op !== 'remove' && layer.type === 'shape') {
          visual.stroke = layer.stroke ? paintColor(layer.stroke) : undefined
        } else if (patch.path[2] === 'radius' && patch.op !== 'remove' && layer.type === 'shape') {
          visual.cornerRadius = layer.radius ?? 0
        } else if (patch.path[2] === 'fontSize' && patch.op !== 'remove' && layer.type === 'text' && visual.tag === 'Text') {
          visual.fontSize = layer.fontSize
        } else if (patch.path[2] === 'fontFamily' && patch.op !== 'remove' && layer.type === 'text' && visual.tag === 'Text') {
          visual.fontFamily = layer.fontFamily
        } else if (patch.path[2] === 'fontWeight' && patch.op !== 'remove' && layer.type === 'text' && visual.tag === 'Text') {
          visual.fontWeight = fontWeightOf(layer)
        } else if (patch.path[2] === 'align' && patch.op !== 'remove' && layer.type === 'text' && visual.tag === 'Text') {
          visual.textAlign = layer.align
        } else if (patch.path[2] === 'text' && patch.op !== 'remove' && layer.type === 'text' && visual.tag === 'Text') {
          // 文本内容走原生属性更新。全量重建会把用户正在用的内部编辑器一起拆掉。
          visual.text = layer.text
        } else if (patch.path[2] === 'blendMode' && patch.op !== 'remove') {
          object.blendMode = toCanvasBlendMode(layer.blendMode)
        } else if (patch.path[2] === 'pathData' && patch.op !== 'remove' && layer.type === 'shape' && visual.tag === 'Path') {
          visual.path = layer.pathData
        } else if (patch.path[2] === 'visible' || patch.path[2] === 'locked') {
          // 播放期间被压制的图层，补丁进来也不能把它放回画面上。
          object.visible = isLayerEffectivelyVisible(document, layerId) && !this.playbackHiddenLayers.has(layerId)
          const groupOwnsPointer = layer.type !== 'group' && this.hasGroupAncestor(document, layerId)
          object.hittable = !isLayerEffectivelyLocked(document, layerId) && !groupOwnsPointer
          object.draggable = !isLayerEffectivelyLocked(document, layerId) && !groupOwnsPointer
        }
      }

      this.document = document
      const affectsEditorGeometry = patches.some((patch) =>
        patch.path[2] === 'transform' || patch.path[2] === 'size'
        || patch.path[2] === 'text' || patch.path[2] === 'fontSize'
        || patch.path[2] === 'fontFamily' || patch.path[2] === 'align'
        || patch.path[2] === 'pathData',
      )
      // Leafer's official synchronisation entry for the editor overlay is
      // `Editor.update()` (mixed in from TransformTool,
      // @leafer-in/editor/dist/editor.esm.js:2162-2167): it refreshes the active
      // edit tool's handle geometry and the selector strokes. Geometry patches
      // must refresh it synchronously, because the overlay controls are
      // hit-tested by the *next* pointer event; deferring this to the animation
      // frame below leaves the resize handles stale for the first press after a
      // resize/scale commit.
      if (affectsEditorGeometry) this.editor?.update?.()
      // Leafer property setters already invalidate the changed display object.
      // forceRender() redraws the entire stage and causes visible flashes during
      // high-frequency appearance edits such as stroke color/width dragging.
      this.scheduleRender(false, false)
      return true
    } finally {
      this.applyingPatches = false
    }
  }

  getViewport(): ViewportState { return { zoom: this.viewport.zoom, pan: { ...this.viewport.pan } } }

  setViewport(viewport: ViewportState): void {
    this.viewport = { zoom: viewport.zoom, pan: { ...viewport.pan } }
    this.applyViewport()
    // The viewport plugin moves the shared zoom layer, but Editor's hit
    // regions and selector geometry are derived from the target bounds. Keep
    // those caches current before the next pointer event after a zoom/pan.
    this.editor?.update?.()
    this.emit('viewportChanged', this.viewport)
  }

  /**
   * 契约方法（可选成员）：切换非破坏性/宽高驱动的 resize 模式。
   * 引擎是 `editSize` 的唯一事实源，模式变化通过 `resizeModeChanged` 事件
   * 广播给 React（Toast、状态栏）。
   */
  setResizeMode(mode: ResizeMode): void {
    if (mode === this.resizeMode) return
    this.resizeMode = mode
    if (this.editor?.config) this.editor.config.editSize = mode
    this.emit('resizeModeChanged', { mode })
  }

  setInteractionMode(mode: 'select' | 'mask-brush' | 'pan'): void {
    const editor = this.editor
    if (!editor) return
    this.interactionMode = mode
    // 移动工具用 Leafer 官方的 `move.drag`：所有拖拽都变成平移，不再由 React
    // 自己记录 pan 起点。
    if (this.leafer?.config?.move) this.leafer.config.move.drag = mode === 'pan'
    if (mode !== 'mask-brush') this.clearMaskBrushPreview()
    // Editor 的显示与命中只有 `syncTreeHitTesting()` 一个出口。
    // 不要在各个 setter 里再各算一遍：多处规则必然漂移（例如 `setSelection`
    // 曾把正在绘制工具手里的编辑器重新打开）。
    this.syncTreeHitTesting()
    if (this.editorInteractive() && this.selectedLayerIds.length > 0) {
      editor.select?.(this.selectedLayerIds.flatMap((id) => {
        const object = this.objectsByLayerId.get(id)
        return object ? [object] : []
      }))
      editor.updateEditBox?.()
    }
    this.requireLeafer().forceRender()
  }

  setToolOwnsPointer(owns: boolean): void {
    if (this.toolOwnsPointer === owns) return
    this.toolOwnsPointer = owns
    this.syncTreeHitTesting()
    this.requireLeafer().forceRender()
  }

  setDrawingTool(tool: LeaferDrawingTool): void {
    this.drawingTool = tool
    const leafer = this.leafer
    if (!leafer) return
    if (this.drawingPreview) {
      this.drawingPreview.remove?.()
      this.drawingPreview = undefined
      this.drawingBounds = undefined
    }
    leafer.mode = tool ? 'draw' : 'normal'
    // 绘制工具的指针归属同样只由 `editorInteractive()` 决定。
    this.syncTreeHitTesting()
    leafer.forceRender()
  }

  setDrawingStyle(style: DrawingStyle): void {
    this.drawingStyle = style
    if (this.drawingPreview && this.drawingTool) {
      this.drawingPreview.set?.({
        fill: style.fill,
        stroke: this.drawingTool === 'text' || style.strokeWidth <= 0 ? undefined : style.stroke,
        strokeWidth: this.drawingTool === 'text' ? 0 : style.strokeWidth,
        ...(this.drawingTool === 'text' ? { fontSize: style.fontSize } : {}),
      })
      this.requireLeafer().forceRender()
    }
  }

  setMaskBrushStyle(style: MaskBrushStyle): void {
    this.maskBrushStyle = {
      radius: Math.max(1, Number(style.radius) || 1),
      hardness: Math.min(1, Math.max(0, Number(style.hardness) || 0)),
      opacity: Math.min(1, Math.max(0, Number(style.opacity) || 0)),
      target: style.target === 'normal' ? 'normal' : 'mask',
      mode: style.mode,
    }
  }

  setLayerPreviewHidden(layerId: string, hidden: boolean): void {
    if (hidden) this.previewHiddenLayers.add(layerId)
    else this.previewHiddenLayers.delete(layerId)
    const object = this.objectsByLayerId.get(layerId)
    if (object) object.visible = !this.previewHiddenLayers.has(layerId) && this.document ? isLayerEffectivelyVisible(this.document, layerId) : false
    this.scheduleRender()
  }

  setLayerPlaybackHidden(layerId: string, hidden: boolean): void {
    if (hidden) this.playbackHiddenLayers.add(layerId)
    else this.playbackHiddenLayers.delete(layerId)
    // 直接改已建对象的可见性，不重建场景：逐帧播放不能每帧重建。
    const object = this.objectsByLayerId.get(layerId)
    if (object) object.visible = !hidden && this.document ? isLayerEffectivelyVisible(this.document, layerId) : false
    this.scheduleRender()
  }

  /**
   * 把图层的绘制源指向外部 canvas。
   *
   * Leafer 的 image paint 最终执行 `drawImage(image.view)`；把 view 换成我们的
   * canvas 之后，每帧往 canvas 上画一帧并通知重绘即可。
   *
   * paint 未必在调用时就绪（对象刚建、图片还在加载），所以这里把 canvas 记下来，
   * 等真正要重绘时再补绑一次——绑定失败一次不该让动画永远不动。
   */
  bindLayerFrameCanvas(layerId: string, canvas: HTMLCanvasElement | null): void {
    if (canvas) this.frameCanvases.set(layerId, canvas)
    else this.frameCanvases.delete(layerId)
    this.applyFrameCanvas(layerId)
    this.refreshLayerFrame(layerId)
  }

  /** 导出等临时用途读取当前帧 canvas，用于结束后恢复播放器绑定。 */
  getLayerFrameCanvas(layerId: string): HTMLCanvasElement | undefined {
    return this.frameCanvases.get(layerId)
  }

  /** 图层在文档坐标下的渲染包围盒（APNG 帧矩形优化用）。 */
  getLayerDocumentBounds(layerId: string): { x: number; y: number; width: number; height: number } | undefined {
    const object = this.objectsByLayerId.get(layerId)
    if (!object?.getBounds) return undefined
    const world = object.getBounds('render', 'world')
    if (!world || !Number.isFinite(world.x) || !Number.isFinite(world.y)) return undefined
    const zoom = this.viewport.zoom || 1
    return {
      x: (world.x - this.viewport.pan.x) / zoom,
      y: (world.y - this.viewport.pan.y) / zoom,
      width: world.width / zoom,
      height: world.height / zoom,
    }
  }

  /**
   * 解除临时帧 canvas，并让 paint 重新从原始静态图构建。
   * 导出 APNG 后如果没有恢复播放器的 canvas，画面会停在最后一帧。
   */
  restoreLayerFrame(layerId: string): void {
    this.frameCanvases.delete(layerId)
    const object = (this.visualObjectsByLayerId.get(layerId) ?? this.objectsByLayerId.get(layerId)) as
      | { forceUpdate?: (type?: string) => void }
      | undefined
    object?.forceUpdate?.('fill')
    this.leafer?.forceRender()
  }

  refreshLayerFrame(layerId: string): void {
    /*
     * 只重绘，**不要** forceUpdate('fill')。
     *
     * forceUpdate('fill') 会让 Leafer 依据 paint.data（原始静态图）重建 image，
     * 我们刚绑上的 canvas 会被冲掉，紧接着渲染的就是那张静态图——画面表现为
     * "某一帧突然跳回原图"。每帧重新确认绑定，然后整体重绘即可。
     */
    if (this.frameCanvases.has(layerId)) this.applyFrameCanvas(layerId)
    if (!this.objectsByLayerId.has(layerId)) return
    if (this.leafer) this.requireLeafer().forceRender()
  }

  /** 把 canvas 写进 paint 的 image.view；paint 未就绪时静默返回，等下一次重试。 */
  private applyFrameCanvas(layerId: string, target?: { __?: { fill?: unknown } }): void {
    const canvas = this.frameCanvases.get(layerId)
    const object = target ?? (this.visualObjectsByLayerId.get(layerId) ?? this.objectsByLayerId.get(layerId)) as { __?: { fill?: unknown } } | undefined
    if (!canvas || !object) return
    const fill = object.__?.fill
    const paint = Array.isArray(fill) ? (fill as Array<Record<string, unknown>>)[0] : undefined
    const image = paint?.image as { view?: unknown; ready?: boolean; width?: number; height?: number } | undefined
    if (!image) return
    image.view = canvas
    image.ready = true
    image.width = canvas.width
    image.height = canvas.height
    /*
     * paint 上还留着由**原始图片**派生的缓存：loadId 用来判断是否要重新加载，
     * style/patternId 是据此生成的图案。只换 image.view 而不动它们，某些渲染路径
     * 仍会取到旧图案——表现出来就是"某一帧突然回到静态原图"。这里一律失效。
     */
    delete (paint as Record<string, unknown>).loadId
    ;(paint as Record<string, unknown>).style = undefined
    ;(paint as Record<string, unknown>).patternId = ''
  }

  setLayerPreviewSource(layerId: string, source: string | null): void {
    if (source) this.layerPreviewSources.set(layerId, source)
    else this.layerPreviewSources.delete(layerId)
    if (this.document) void this.replaceDocument(this.document)
  }

  setLayerMaskPreviewSource(layerId: string, source: string | null): void {
    if (source) this.layerMaskPreviewSources.set(layerId, source)
    else this.layerMaskPreviewSources.delete(layerId)
    if (this.document) void this.replaceDocument(this.document)
  }


  clearMaskBrushPreview(): void {
    const pen = this.brushPen
    if (!pen) return
    pen.visible = false
    pen.clearPath?.()
    // 隐藏 + clearPath() 已让 Leafer 自己把 Pen 的旧/新包围盒并入增量重绘块
    // （Renderer.__onLayoutEnd → addBlock(item.updatedBounds)），
    // 不需要也不应该整舞台 forceRender()。
  }

  resize(size: CanvasSize): void {
    this.requireLeafer().resize({ width: Math.max(1, size.width), height: Math.max(1, size.height) })
    this.applyViewport()
  }

  hitTest(point: Point): readonly HitTestResult[] {
    const picked = this.requireTree().pick({
      x: point.x * this.viewport.zoom + this.viewport.pan.x,
      y: point.y * this.viewport.zoom + this.viewport.pan.y,
    })
    const target = picked?.target ?? picked
    const layerId = target?.data?.layerId ?? target?.id
    return typeof layerId === 'string' ? [{ layerId, point: { ...point } }] : []
  }

  /**
   * 文本专用命中：文本的可见字形可能很稀疏，但用户点击文本区域（bbox 内）就应该选中它。
   * 用图层 document 矩阵的逆矩阵把文档点换到图层局部坐标，再判断 size 包围盒。
   */
  hitTestText(point: Point): readonly HitTestResult[] {
    const document = this.document
    if (!document) return []
    const layers = Object.values(document.layers)
    for (let index = layers.length - 1; index >= 0; index -= 1) {
      const layer = layers[index]
      if (layer?.type !== 'text' || layer.visible === false) continue
      if (isLayerEffectivelyLocked(document, layer.id)) continue
      const inverse = invertAffine2D(layerDocumentMatrix(document, layer.id))
      if (!inverse) continue
      const localX = inverse.a * point.x + inverse.c * point.y + inverse.e
      const localY = inverse.b * point.x + inverse.d * point.y + inverse.f
      if (localX < 0 || localY < 0 || localX > layer.size.width || localY > layer.size.height) continue
      return [{ layerId: layer.id, point: { ...point } }]
    }
    return []
  }

  getSelection(): readonly string[] {
    return [...this.selectedLayerIds]
  }

  setSelection(ids: readonly string[]): void {
    // 切层会改变键盘步进的目标 ⇒ 未决 burst 必须先成笔（任务卡：切换图层要安全收尾）。
    this.flushNonPointerBurst()
    const selected = new Set(ids)
    this.selectedLayerIds = [...ids]
    for (const [layerId, object] of this.objectsByLayerId) {
      object.selected = selected.has(layerId)
      const layer = this.document?.layers[layerId]
      const locked = layer ? isLayerEffectivelyLocked(this.document!, layerId) : true
      const groupOwnsPointer = layer?.type !== 'group' && this.document
        ? this.hasGroupAncestor(this.document, layerId)
        : false
      // clipping 的内容默认不参与画布命中（选中 base 时拖动的是“窗口”），
      // 只有它自己在图层栏被选中后才允许从画布拖动内容。
      const clippedContent = layer?.clipping?.enabled === true
      const pointerEnabled = !locked && !groupOwnsPointer
        && (!this.clippingBaseLayerIds.has(layerId) || selected.has(layerId))
        && (!clippedContent || selected.has(layerId))
      object.hittable = pointerEnabled
      object.draggable = pointerEnabled
      object.selectable = pointerEnabled
    }
    if (this.editor) {
      // 选区变化不能改变“编辑器是否接管指针”的结论：工具/绘制模式仍可能
      // 独占指针（例如图形工具刚提交一个新图层时会走到这里）。
      // 统一入口是 `syncTreeHitTesting()`，它同时维护 editor 与 tree 的命中。
      this.syncTreeHitTesting()
      this.suppressEditorSelection = true
      try {
        if (ids.length === 0) this.withTreeHitTesting(() => this.editor?.cancel())
        else this.withTreeHitTesting(() => this.editor?.select(ids.flatMap((id) => {
          const object = this.objectsByLayerId.get(id)
          return object ? [object] : []
        })))
      } finally {
        this.suppressEditorSelection = false
      }
      // A native marquee can finish in the same pointer transaction that
      // changes Editor.target. Refresh the selector after the target has been
      // replaced so its bounds and handles are painted for the new selection.
      this.editor.update?.()
    }
    this.emit('selectionChanged', { layerIds: [...ids] })
    // 属性面板/多 workspace 切换时，已卸载的引擎仍可能收到一次 selectionChanged；
    // 不能因此抛 "Leafer canvas is not mounted" 或触发未知的 fallback 绘制。
    if (!this.leafer) return
    this.leafer.forceRender()
  }

  cancelTextDrawing(): void {
    if (this.drawingTool !== 'text' || !this.drawingPreview) return
    this.drawingPreview.remove?.()
    this.drawingPreview = undefined
    this.drawingBounds = undefined
    this.requireLeafer().forceRender()
  }

  consumeNextTextTap(): void {
    this.textTapConsumed = true
    window.setTimeout(() => { this.textTapConsumed = false }, 2000)
  }

  addTextAt(point: Point): void {
    if (!this.document) return
    this.commitDrawingElement('text', {
      x: Number(point.x),
      y: Number(point.y),
      width: 160,
      height: Math.max(32, Math.ceil(this.drawingStyle.fontSize * 1.5)),
    })
  }

  openTextEditor(layerId: string): void {
    const layer = this.document?.layers[layerId]
    const object = this.objectsByLayerId.get(layerId)
    if (layer?.type !== 'text' || !object || !this.editor) return
    // CLIP-EDGE-02：被裁剪 text 的 proxy 是 Rect（Leafer 没有给 Rect 注册 inner editor），
    // 改用它下面那个与文档空间对齐的镜像 Text；关闭时既有 `innerEditor.close` 处理器按
    // `data.layerId` 写回文档，clipping overlay 随文档补丁重建。
    this.editor.openInnerEditor?.(this.textEditorTargets.get(layerId) ?? this.visualObjectsByLayerId.get(layerId) ?? object)
  }

  async export(options: ExportOptions): Promise<Blob> {
    const tree = this.requireTree()
    const fileType = options.format.slice('image/'.length)
    const result = await tree.export(fileType, { blob: true, quality: options.quality ?? 1 })
    if (result.error) throw result.error
    if (!(result.data instanceof Blob)) throw new Error('Leafer document export did not return an image Blob')
    return result.data
  }

  notifyError(error: unknown): void {
    this.emit('error', { error })
  }

  subscribe<E extends keyof EngineEventMap>(event: E, listener: (payload: EngineEventMap[E]) => void): Unregister {
    const listeners = this.listeners.get(event) ?? new Set()
    listeners.add(listener as (payload: unknown) => void)
    this.listeners.set(event, listeners)
    return () => listeners.delete(listener as (payload: unknown) => void)
  }

  private loadImage(url: string): Promise<HTMLImageElement> {
    const cached = this.imageCache.get(url)
    if (cached) return cached
    const pending = loadBrowserImage(url)
    this.imageCache.set(url, pending)
    pending.catch(() => this.imageCache.delete(url))
    return pending
  }

  /**
   * 把原生反相栅格遮罩预先烘焙成一张图。
   *
   * Leafer 的 mask 没有“反相”开关，但反相只依赖遮罩资产本身，和图层/视口无关。
   * 因此按资产对象身份缓存一次，避免每次重建都逐像素处理。
   */
  private async prepareInvertedMasks(document: EditorDocument): Promise<void> {
    const globalDocument = typeof globalThis.document === 'undefined' ? undefined : globalThis.document
    for (const layer of Object.values(document.layers)) {
      const mask = layer.mask
      if (!mask?.inverted || !mask.assetId || mask.enabled === false) continue
      const asset = document.assets[mask.assetId]
      if (!asset) continue
      const mode = mask.mode === 'alpha' ? 'alpha' : 'luminance'
      const cached = this.invertedMaskCache.get(asset)
      if (cached?.has(mode)) continue
      const url = resolveDocumentAssetUrl(asset)
      if (!url || !globalDocument) continue
      try {
        const image = await this.loadImage(url)
        const width = image.naturalWidth || image.width
        const height = image.naturalHeight || image.height
        if (width <= 0 || height <= 0) continue
        const canvas = globalDocument.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) continue
        context.drawImage(image, 0, 0, width, height)
        const pixels = context.getImageData(0, 0, width, height)
        for (let index = 0; index < pixels.data.length; index += 4) {
          if (mode === 'alpha') {
            pixels.data[index] = 255
            pixels.data[index + 1] = 255
            pixels.data[index + 2] = 255
            pixels.data[index + 3] = 255 - pixels.data[index + 3]!
          } else {
            const alpha = (pixels.data[index + 3] ?? 0) / 255
            const level = Math.round(((pixels.data[index] ?? 0) * 0.2126 + (pixels.data[index + 1] ?? 0) * 0.7152 + (pixels.data[index + 2] ?? 0) * 0.0722) * alpha)
            const coverage = 255 - level
            pixels.data[index] = coverage
            pixels.data[index + 1] = coverage
            pixels.data[index + 2] = coverage
            pixels.data[index + 3] = 255
          }
        }
        context.putImageData(pixels, 0, 0)
        const next = new Map(this.invertedMaskCache.get(asset) ?? [])
        next.set(mode, canvas.toDataURL('image/png'))
        this.invertedMaskCache.set(asset, next)
      } catch {
        // 反相遮罩不可用时宁可不挂遮罩，也不要把未遮罩内容当成成功。
      }
    }
  }

  /** 收集所有 clipping base：它们的画布命中由裁剪组的透明面接管。 */
  private collectClippingBases(document: EditorDocument): void {
    const set = new Set<string>()
    for (const layer of Object.values(document.layers)) {
      if (!layer.clipping?.enabled) continue
      const baseLayerId = resolveClippingBase(document, layer.id).baseLayerId
      if (baseLayerId) set.add(baseLayerId)
    }
    this.clippingBaseLayerIds = set
  }

  /** 收集所有 vector mask 源图层：主画布不投影它们（原生 mask 子元素自身不渲染）。 */
  private collectMaskSourceLayers(document: EditorDocument): void {
    const set = new Set<string>()
    for (const layer of Object.values(document.layers)) {
      const sourceLayerId = layer.mask?.sourceLayerId
      if (sourceLayerId) set.add(sourceLayerId)
    }
    this.maskSourceLayerIds = set
  }

  /**
   * 原生遮罩元素：raster 走 `grayscale` / `pixel`，vector 走 `path` / `pixel`。
   *
   * `space` 是遮罩要落入的本地空间尺寸（图层自身或 group 的 size），
   * 遮罩元素最终作为兄弟节点中**最靠下**的一个，影响它上面的内容。
   */
  private createMaskElement(
    document: EditorDocument,
    owner: EditorLayer,
    mask: LayerMask,
    space: { width: number; height: number },
  ): LeaferNative | undefined {
    const ui = requireUiClasses()
    const strength = Number.isFinite(mask.strength) ? Math.max(0, Math.min(1, mask.strength!)) : 1
    if (!Number.isFinite(space.width) || !Number.isFinite(space.height) || space.width <= 0 || space.height <= 0) return undefined
    const maskType = mask.mode === 'alpha' ? 'pixel' : 'grayscale'

    if (mask.sourceLayerId) {
      const source = document.layers[mask.sourceLayerId]
      if (!source || (source.type !== 'shape' && source.type !== 'text')) return undefined
      if (mask.inverted) {
        // 反相 vector mask 没有原生开关：把源形状投影成 owner 尺寸的黑白 SVG，
        // 作为原生 grayscale mask 使用。image 用资产尺寸，shape/text 用图层尺寸。
        const url = createVectorMaskDataUrl(document, owner, source, true)
        if (!url) return undefined
        const asset = owner.type === 'image' ? document.assets[owner.assetId] : undefined
        const width = Math.max(1, Math.round(asset?.width ?? space.width))
        const height = Math.max(1, Math.round(asset?.height ?? space.height))
        const element = new ui.Image({ url, width, height, mask: maskType, hittable: false, opacity: strength })
        element.setTransform?.({ a: space.width / width, b: 0, c: 0, d: space.height / height, e: 0, f: 0 })
        return element
      }
      const element = source.type === 'text'
        ? new ui.Text({
            width: source.size.width,
            height: source.size.height,
            text: source.text,
            fontFamily: source.fontFamily,
            fontSize: source.fontSize,
            fill: '#ffffff',
            textAlign: source.align,
            hittable: false,
          })
        : this.createShapeMaskElement(source)
      const ownerMatrix = layerDocumentMatrix(document, owner.id)
      const sourceMatrix = layerDocumentMatrix(document, source.id)
      const cached = this.maskRelativeCache.get(mask.id)
      const sourceUnchanged = cached ? sameAffine(cached.source, sourceMatrix) : false
      const relative = mask.linked !== false && cached && sourceUnchanged
        ? cached.relative
        : multiplyAffine2D(invertAffine2D(ownerMatrix), sourceMatrix)
      this.maskRelativeCache.set(mask.id, { source: sourceMatrix, relative })
      element.setTransform?.(relative)
      element.mask = source.type === 'text' ? 'pixel' : 'path'
      element.opacity = strength
      element.hittable = false
      element.draggable = false
      element.selectable = false
      return element
    }

    if (mask.assetId) {
      const asset = document.assets[mask.assetId]
      if (!asset) return undefined
      let url = resolveDocumentAssetUrl(asset)
      if (!url) return undefined
      if (mask.inverted) {
        const cached = this.invertedMaskCache.get(asset)?.get(mask.mode === 'alpha' ? 'alpha' : 'luminance')
        if (!cached) return undefined
        url = cached
      }
      const width = Math.max(1, asset.width ?? space.width)
      const height = Math.max(1, asset.height ?? space.height)
      const element = new ui.Image({
        url,
        width,
        height,
        mask: maskType,
        hittable: false,
        opacity: strength,
      })
      element.setTransform?.({ a: space.width / width, b: 0, c: 0, d: space.height / height, e: 0, f: 0 })
      return element
    }

    return undefined
  }

  private createShapeMaskElement(source: Extract<EditorLayer, { type: 'shape' }>): LeaferNative {
    const ui = requireUiClasses()
    const fill = '#ffffff'
    const stroke = source.stroke ? fill : undefined
    const strokeWidth = source.stroke ? source.strokeWidth ?? 0 : 0
    if (source.shape === 'path' && source.pathData) {
      return new ui.Path({ width: source.size.width, height: source.size.height, path: source.pathData, fill, stroke, strokeWidth })
    }
    if (source.shape === 'ellipse') {
      return new ui.Ellipse({ width: source.size.width, height: source.size.height, fill, stroke, strokeWidth })
    }
    return new ui.Rect({
      width: source.size.width,
      height: source.size.height,
      fill,
      stroke,
      strokeWidth,
      cornerRadius: source.radius ?? 0,
    })
  }

  /** 图像图层 + 原生遮罩：外层 Box 负责命中/变换，内层 Image 与 mask 子节点一起被裁剪。 */
  private wrapWithNativeMask(
    document: EditorDocument,
    layer: EditorLayer,
    inner: LeaferNative,
    common: Record<string, unknown>,
  ): LeaferNative {
    const mask = layer.mask
    if (!mask || mask.enabled === false) return inner
    const maskElement = this.createMaskElement(document, layer, mask, { width: layer.size.width, height: layer.size.height })
    if (!maskElement) return inner
    const ui = requireUiClasses()
    const wrapper = new ui.Box({
      ...common,
      width: layer.size.width,
      height: layer.size.height,
      fill: 'rgba(0, 0, 0, 0.004)',
      resizeChildren: true,
      hitChildren: false,
      data: { layerId: layer.id },
    })
    inner.x = 0
    inner.y = 0
    inner.scaleX = 1
    inner.scaleY = 1
    inner.rotation = 0
    inner.skewX = 0
    inner.skewY = 0
    inner.flipX = false
    inner.flipY = false
    inner.opacity = 1
    inner.blendMode = 'source-over'
    inner.visible = true
    inner.hittable = false
    inner.draggable = false
    inner.selectable = false
    inner.id = `${layer.id}::content`
    inner.data = { layerId: layer.id, canvasforgeMaskedInner: true }
    wrapper.add(maskElement)
    wrapper.add(inner)
    this.visualObjectsByLayerId.set(layer.id, inner)
    return wrapper
  }

  private resetLocalTransform(object: LeaferNative): void {
    if (typeof object.setTransform === 'function') {
      object.setTransform({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })
      return
    }
    object.x = 0
    object.y = 0
    object.scaleX = 1
    object.scaleY = 1
    object.rotation = 0
    object.skewX = 0
    object.skewY = 0
    object.flipX = false
    object.flipY = false
  }

  /**
   * 按兄弟顺序投影一组图层，并把 clipping 链折叠成 Leafer 原生 Group：
   * base 作为 `mask: 'clipping'` 的子节点，content 放在它上面。
   */
  private projectChildren(document: EditorDocument, ids: readonly string[], parentOrigin: Point): LeaferNative[] {
    const result: LeaferNative[] = []
    const consumed = new Set<string>()
    const clippedByBase = new Map<string, string[]>()
    for (const id of ids) {
      const layer = document.layers[id]
      if (!layer?.clipping?.enabled) continue
      const baseLayerId = resolveClippingBase(document, id).baseLayerId
      if (!baseLayerId || baseLayerId === id || !ids.includes(baseLayerId)) continue
      const list = clippedByBase.get(baseLayerId) ?? []
      list.push(id)
      clippedByBase.set(baseLayerId, list)
    }

    for (const id of ids) {
      if (consumed.has(id)) continue
      const layer = document.layers[id]
      if (!layer) continue
      const clipped = clippedByBase.get(id)
      if (clipped && clipped.length > 0 && !layer.clipping?.enabled) {
        const ui = requireUiClasses()
        const group = new ui.Box({
          x: layer.transform.x - parentOrigin.x,
          y: layer.transform.y - parentOrigin.y,
          scaleX: layer.transform.scaleX,
          scaleY: layer.transform.scaleY,
          rotation: layer.transform.rotation,
          skewX: layer.transform.skewX,
          skewY: layer.transform.skewY,
          flipX: layer.transform.flipX,
          flipY: layer.transform.flipY,
          width: layer.size.width,
          height: layer.size.height,
          fill: 'rgba(0, 0, 0, 0.004)',
          hitSelf: true,
          hittable: true,
          draggable: true,
          data: { canvasforgeClippingGroup: true },
        })
        const base = this.projectLayer(document, id, { x: layer.transform.x, y: layer.transform.y })
        if (base) {
          this.resetLocalTransform(base)
          base.mask = 'clipping'
          group.add(base)
        }
        const baseInverse = invertAffine2D(layerDocumentMatrix(document, id))
        for (const contentId of clipped) {
          const content = this.projectLayer(document, contentId, { x: 0, y: 0 })
          if (!content) continue
          content.setTransform?.(multiplyAffine2D(baseInverse, layerDocumentMatrix(document, contentId)))
          group.add(content)
          consumed.add(contentId)
        }
        this.enableClippingHitSurface(group, id, clipped, layerDocumentMatrix(document, id))
        result.push(group)
        consumed.add(id)
        continue
      }
      const object = this.projectLayer(document, id, parentOrigin)
      if (object) result.push(object)
    }
    return result
  }

  /**
   * clipping 组的原生命中面。
   *
   * Leafer 的 clipping mask 元素本身不参与命中，base/content 又可能互相覆盖，
   * 因此给整个裁剪链一个透明命中面：默认拖动 base（窗口），当图层栏选中某个
   * content 时拖动该 content。拖动帧里原生 Dragger 会移动这个命中面，所以每帧
   * 把它复位，再把位移写到真正的目标对象上。
   */
  private enableClippingHitSurface(
    group: LeaferNative,
    baseId: string,
    contentIds: readonly string[],
    baseMatrix: { a: number; b: number; c: number; d: number; e: number; f: number },
  ): void {
    const ids = [baseId, ...contentIds]
    group.hittable = true
    group.draggable = true
    group.data = { ...(group.data ?? {}), canvasforgeClippingGroup: true, canvasforgeClippingBaseId: baseId }
    for (const childId of ids) {
      const object = this.objectsByLayerId.get(childId)
      const bounds = object?.getBounds?.('box', group)
      if (!bounds) continue
      group.width = Math.max(Number(group.width) || 0, bounds.x + bounds.width)
      group.height = Math.max(Number(group.height) || 0, bounds.y + bounds.height)
    }
    const snapshot = {
      x: group.x,
      y: group.y,
      scaleX: group.scaleX,
      scaleY: group.scaleY,
      rotation: group.rotation,
      skewX: group.skewX,
      skewY: group.skewY,
      flipX: group.flipX,
      flipY: group.flipY,
    }
    const restore = (): void => {
      group.x = snapshot.x
      group.y = snapshot.y
      group.scaleX = snapshot.scaleX
      group.scaleY = snapshot.scaleY
      group.rotation = snapshot.rotation
      group.skewX = snapshot.skewX
      group.skewY = snapshot.skewY
      group.flipX = snapshot.flipX
      group.flipY = snapshot.flipY
    }
    const baseInverse = invertAffine2D(baseMatrix)
    let drag: { layerId: string; object: LeaferNative; startX: number; startY: number; startDoc: Point } | null = null

    group.on?.('drag.start', (event: LeaferNative) => {
      const layerId = [...this.selectedLayerIds].reverse().find((id) => ids.includes(id)) ?? baseId
      const object = this.objectsByLayerId.get(layerId)
      const point = event?.getPagePoint?.()
      if (!object || !point) return
      drag = { layerId, object, startX: Number(object.x) || 0, startY: Number(object.y) || 0, startDoc: point }
      this.startNativeInteraction('move', [layerId])
    })
    group.on?.('drag', (event: LeaferNative) => {
      if (!drag) return
      const point = event?.getPagePoint?.()
      if (!point) return
      const docDx = point.x - drag.startDoc.x
      const docDy = point.y - drag.startDoc.y
      const localDx = baseInverse.a * docDx + baseInverse.c * docDy
      const localDy = baseInverse.b * docDx + baseInverse.d * docDy
      drag.object.x = drag.startX + localDx
      drag.object.y = drag.startY + localDy
      restore()
      this.editor?.update?.()
      this.scheduleRender()
    })
    group.on?.('drag.end', () => {
      restore()
      if (!drag) return
      const layer = this.document?.layers[drag.layerId]
      const object = drag.object
      if (layer && object) {
        const nextX = baseMatrix.a * Number(object.x) + baseMatrix.c * Number(object.y) + baseMatrix.e
        const nextY = baseMatrix.b * Number(object.x) + baseMatrix.d * Number(object.y) + baseMatrix.f
        this.emit('interactionCommitted', {
          patches: [{
            op: 'replace',
            path: ['layers', drag.layerId, 'transform'],
            value: { ...layer.transform, x: nextX, y: nextY },
          }],
        })
      }
      drag = null
      this.clearAlignmentGuides()
      this.nativeInteractionActive = false
      this.restoreEditorAfterNativeDrag()
    })
    group.on?.('tap', () => {
      if (this.selectedLayerIds.some((id) => ids.includes(id))) return
      this.setSelection([baseId])
    })
  }

  private projectLayer(
    document: EditorDocument,
    layerId: string,
    parentOrigin: Point,
  ): LeaferNative | undefined {
    const layer = document.layers[layerId]
    if (!layer) return undefined
    // vector mask 的源图层在主画布不渲染；它只在遮罩元素内部（以及 Mask Editor）出现。
    if (this.maskSourceLayerIds.has(layer.id)) return undefined
    const groupOwnsPointer = layer.type !== 'group' && this.hasGroupAncestor(document, layer.id)
    const common = {
      id: layer.id,
      // Canonical layer positions are document-space coordinates. Leafer
      // children are local to their Group, so subtract the parent origin.
      x: layer.transform.x - parentOrigin.x,
      y: layer.transform.y - parentOrigin.y,
      scaleX: layer.transform.scaleX,
      scaleY: layer.transform.scaleY,
      rotation: layer.transform.rotation,
      // FIX-PIVOT-PARITY：与采样矩阵同一口径；Leafer 围绕左上原点做 rotate/skew/scale。
      skewX: layer.transform.skewX,
      skewY: layer.transform.skewY,
      opacity: layer.opacity,
      // FIX-WAND-COMPOSE：Leafer 之前未应用 blendMode（Fabric 已应用），画面会与
      // `composeDocumentImage` 的合成不一致 ⇒ 魔棒采样与所见不符。只加这一项，
      // 其它视觉属性保持原样。
      blendMode: toCanvasBlendMode(layer.blendMode),
      // 播放期间被临时压制的图层在建场景时也要保持隐藏，否则一次补丁重建就会闪回来。
      visible: isLayerEffectivelyVisible(document, layer.id) && !this.playbackHiddenLayers.has(layer.id),
      // Children remain hittable for pointer routing, but the parent Group
      // owns movement on the canvas.
      // clipping 内容的画布命中要等它被选中（见 setSelection），否则会抢走 base 的拖拽。
      hittable: !isLayerEffectivelyLocked(document, layer.id) && !groupOwnsPointer && layer.clipping?.enabled !== true && !this.clippingBaseLayerIds.has(layer.id),
      draggable: !isLayerEffectivelyLocked(document, layer.id) && !groupOwnsPointer && layer.clipping?.enabled !== true && !this.clippingBaseLayerIds.has(layer.id),
      selectable: !isLayerEffectivelyLocked(document, layer.id) && !groupOwnsPointer && layer.clipping?.enabled !== true && !this.clippingBaseLayerIds.has(layer.id),
      data: { layerId: layer.id },
    }
    const ui = requireUiClasses()
    let object: LeaferNative
    if (layer.type === 'group') {
      object = new ui.Group({
        ...common,
        width: layer.size.width,
        height: layer.size.height,
        // A Group has no paint of its own, so Leafer otherwise routes the
        // pointer to the visible child even when `hitChildren` is disabled.
        // Keep the group hit area transparent: it must own the drag without
        // changing the rendered result.
        fill: 'rgba(0, 0, 0, 0)',
        hitChildren: false,
      })
      for (const child of this.projectChildren(document, layer.childIds, { x: layer.transform.x, y: layer.transform.y })) {
        object.add(child)
      }
      if (layer.mask && layer.mask.enabled !== false) {
        const maskElement = this.createMaskElement(document, layer, layer.mask, { width: layer.size.width, height: layer.size.height })
        if (maskElement) {
          if (typeof object.addAt === 'function') object.addAt(maskElement, 0)
          else object.add(maskElement)
        }
      }
    } else if (layer.type === 'text') {
      object = new ui.Text({ ...common, width: layer.size.width, height: layer.size.height, text: layer.text, fill: paintColor(layer.fill), fontFamily: layer.fontFamily, fontSize: layer.fontSize, fontWeight: fontWeightOf(layer), textAlign: layer.align })
      this.textEditorTargets.set(layer.id, object)
    } else if (layer.type === 'shape' && layer.shape === 'path' && layer.pathData) {
      object = new ui.Path({
        ...common,
        width: layer.size.width,
        height: layer.size.height,
        path: layer.pathData,
        fill: paintToLeaferFill(layer.fill, (id) => resolveDocumentAssetUrl(document.assets[id])) as never,
        stroke: layer.stroke ? paintColor(layer.stroke) : undefined,
        strokeWidth: layer.strokeWidth ?? 0,
      })
    } else if (layer.type === 'shape') {
      const shapeFill = paintToLeaferFill(layer.fill, (id) => resolveDocumentAssetUrl(document.assets[id])) as never
      const shapeStroke = layer.stroke ? paintColor(layer.stroke) : undefined
      const shapeStrokeWidth = layer.strokeWidth ?? 0
      const box = { width: layer.size.width, height: layer.size.height }
      if (layer.shape === 'triangle') {
        // 顶点朝上、底边贴满：三角形的语义由形状决定，调用方不需要传 points。
        object = new ui.Polygon({ ...common, ...box, points: [box.width / 2, 0, box.width, box.height, 0, box.height], fill: shapeFill, stroke: shapeStroke, strokeWidth: shapeStrokeWidth })
      } else if (layer.shape === 'polygon') {
        const sides = layer.points && layer.points.length >= 3 ? layer.points.length : 6
        object = new ui.Polygon({ ...common, ...box, points: regularPolygonPoints(box.width, box.height, sides), fill: shapeFill, stroke: shapeStroke, strokeWidth: shapeStrokeWidth })
      } else if (layer.shape === 'line') {
        // 线条用扁矩形而不是 stroke-only 图元：零面积路径在部分渲染路径上不可见、也无法被点中。
        const thickness = Math.max(1, shapeStrokeWidth || 1)
        object = new ui.Rect({ ...common, width: box.width, height: thickness, fill: layer.fill ? shapeFill : (shapeStroke as never), stroke: undefined as never, strokeWidth: 0, cornerRadius: 0 })
      } else if (layer.shape === 'ellipse') {
        object = new ui.Ellipse({ ...common, ...box, fill: shapeFill, stroke: shapeStroke, strokeWidth: shapeStrokeWidth, cornerRadius: layer.radius ?? 0 })
      } else {
        object = new ui.Rect({ ...common, ...box, fill: shapeFill, stroke: shapeStroke, strokeWidth: shapeStrokeWidth, cornerRadius: layer.radius ?? 0 })
      }
    } else if (layer.type === 'image') {
      const asset = document.assets[layer.assetId]
      const url = this.layerPreviewSources.get(layer.id) ?? resolveDocumentAssetUrl(asset)
      if (url) {
        object = new ui.Image({ ...common, width: layer.size.width, height: layer.size.height, url })
        if (this.frameCanvases.has(layer.id)) this.applyFrameCanvas(layer.id, object as never)
        object.on?.('image.loaded', () => this.scheduleRender())
        object.on?.('image.error', () => this.scheduleRender())
      } else {
        object = new ui.Rect({ ...common, width: layer.size.width, height: layer.size.height, fill: '#888888' })
      }
    } else {
      object = new ui.Rect({ ...common, width: layer.size.width, height: layer.size.height, fill: '#888888' })
    }

    // image/shape/text 统一走原生 mask；TextEditor 仍指向包装前的内层 Text。
    // 产品决策：inverted text 使用 baked SVG 投影（Leafer Text 的 vector mask 不能稳定裁切字形）。
    if (layer.type !== 'group' && layer.mask && layer.mask.enabled !== false) {
      const invertedText = layer.type === 'text' && layer.mask.inverted === true && layer.mask.sourceLayerId
      if (invertedText) {
        const source = document.layers[layer.mask.sourceLayerId!]
        if (source && (source.type === 'shape' || source.type === 'text')) {
          const maskedUrl = createVectorMaskedLayerDataUrl(layer, source, true, (id) => { const a = document.assets[id]; const url = resolveDocumentAssetUrl(a); return url ? { url, width: a?.width ?? 1, height: a?.height ?? 1 } : undefined })
          if (maskedUrl) object = new ui.Image({ ...common, width: layer.size.width, height: layer.size.height, url: maskedUrl })
        }
      } else {
        object = this.wrapWithNativeMask(document, layer, object, common as Record<string, unknown>)
      }
    }

    this.objectsByLayerId.set(layer.id, object)
    this.bindObjectEvents(object, layer.id)
    return object
  }

  private bindObjectEvents(object: LeaferNative, layerId: string): void {
    object.on?.('tap', (event: LeaferNative) => {
      const target = event?.target ?? object
      const directTargetLayerId = target?.data?.layerId ?? layerId
      const targetLayerId = this.resolveCanvasSelectionLayerId(directTargetLayerId)
      if (typeof targetLayerId !== 'string' || !this.editor) return
      // The bridge owns object-to-document selection synchronization. Preserve
      // Shift selection instead of replacing the existing Editor target with
      // the last tapped object (which is especially visible after zooming).
      const nextSelection = event?.shiftKey
        ? (this.selectedLayerIds.includes(targetLayerId)
          ? this.selectedLayerIds.filter((id) => id !== targetLayerId)
          : [...this.selectedLayerIds, targetLayerId])
        : [targetLayerId]
      // EditSelect also listens to the same tap. Apply the document selection
      // in a microtask so it is the final state after both handlers run.
      queueMicrotask(() => this.setSelection(nextSelection))
    })
    object.on?.('drag.start', () => {
      if (this.document && this.hasGroupAncestor(this.document, layerId)) return
      /*
       * 单选拖动不隐藏编辑器。
       *
       * 这一行 `suspendEditorForNativeDrag()` 是"单选拖拽时外框消失"的源头：
       * 它把 editor.visible 设为 false，而拖动帧里又被 keepEditorHiddenWhileDragging
       * 逐帧压住，松手才由 restoreEditorAfterNativeDrag 恢复——拖动期间整个框是空的。
       * 框的位置由每帧 updateEditBox() 维持，不需要靠隐藏来避免错位。
       */
      this.startNativeInteraction('move', [layerId])
    })
    object.on?.('drag', () => {
      if (this.document && this.hasGroupAncestor(this.document, layerId)) return
      // The direct draggable projection moves the native object. Keep the
      // official Editor overlay in sync on every drag frame, not only after
      // the canvasforge interaction is committed. This remains entirely local to the
      // native Leafer scene; the document is committed by drag.end.
      const layer = this.document?.layers[layerId]
      this.constrainObjectTransform(object, layerId, layer?.type === 'group' ? { snap: false } : undefined)
      this.updateAlignmentGuides([object])
        /*
       * 这里原先每帧调用 keepEditorHiddenWhileDragging()，把选框压掉。
       * 移除后拖动期间不再压制 editor——外框的显示交由 Leafer 自己管理。
       */
      this.scheduleRender()
    })
    object.on?.('drag.end', (event: LeaferNative) => {
      if (this.document && this.hasGroupAncestor(this.document, layerId)) return
      this.commitTransform(event?.target ?? object, layerId)
      this.clearAlignmentGuides()
      this.nativeInteractionActive = false
      this.restoreEditorAfterNativeDrag()
    })
  }

  private bindEditorEvents(editor: LeaferNative): void {
    // TextEditor is Leafer's official inner-editor plugin. Let Leafer own the
    // double-click gesture and editable DOM; persist its committed value into
    // the document/history only when the official inner editor closes.
    const innerEditorClose = editorClasses?.InnerEditorEvent?.CLOSE ?? 'innerEditor.close'
    editor.on?.(innerEditorClose, (event: LeaferNative) => {
      const target = event?.editTarget
      const layerId = target?.data?.layerId
      const layer = typeof layerId === 'string' ? this.document?.layers[layerId] : undefined
      if (layer?.type !== 'text' || typeof target?.text !== 'string' || target.text === layer.text) return
      this.emit('interactionCommitted', {
        patches: [{ op: 'replace', path: ['layers', layerId, 'text'], value: target.text }],
      })
    })

    editor.on?.('editor.select', (event: LeaferNative) => {
      if (this.suppressEditorSelection) return
      const selectedItems = event?.value
        ? (Array.isArray(event.value) ? event.value : [event.value])
        : (event?.list ?? [])
      const layerIds = selectedItems.flatMap((item: LeaferNative) => {
        const layerId = item?.data?.layerId
        return typeof layerId === 'string' ? [layerId] : []
      })
      // The Editor can emit a transient empty select while its edit tool takes
      // ownership of a pointer drag. The document selection is cleared by the
      // app-level blank tap handler, so do not erase it during an active edit.
      if (layerIds.length === 0 && this.selectedLayerIds.length > 0) return
      this.syncSelection(layerIds)
    })

    for (const eventName of ['editor.move', 'editor.scale', 'editor.rotate', 'editor.skew']) {
      editor.on?.(eventName, (event: LeaferNative) => {
        const mode = eventName === 'editor.scale'
          ? 'resize'
          : eventName === 'editor.rotate' ? 'rotate' : eventName === 'editor.skew' ? 'skew' : 'move'
        const targets = this.getEditorTransformTargets(event)
        // Leafer 对**方向键**（`EditBox.onArrow` → `TransformTool.move`）和指针拖拽
        // 派发同一个 `editor.move` 事件；区别只在于有没有指针手势。判定必须发生在
        // `startNativeInteraction()` 之前，并把结果带进本次处理（事件本身是同步的）。
        // 文档补丁正在落到图层上（Undo/Redo/外部命令触发的重投影）时，Leafer 也可能派发
        // editor.move —— 那不是用户手势，不能开交互也不能提交，否则 Redo 后历史会多出一笔。
        if (this.applyingPatches) {
          this.scheduleRender()
          return
        }
        const pointerGesture = this.isPointerGestureActive()
        this.startNativeInteraction(mode, targets.flatMap((item) => {
          const layerId = item?.data?.layerId
          return typeof layerId === 'string' ? [layerId] : []
        }))
        if (eventName === 'editor.move' || eventName === 'editor.scale') {
          if (pointerGesture) {
            // Leafer's multi-selection is transformed by EditTool as one
            // transaction. The constraint pass therefore snaps the union once
            // and applies one shared correction to every child; snapping each
            // child independently would make the edit box drift from the union.
            this.constrainEditorTransforms(event)
            this.updateAlignmentGuides(targets)
          } else {
            // 键盘/程序化步进**不做吸附**：吸附是指针拖拽的辅助（画布边缘/中线/参考线），
            // 而方向键是精确的 1 文档像素步进 —— 实测图层水平居中时，每次 ArrowRight
            // 都落在"画布中线"吸附距离内被弹回 x=160，移动被吞掉。这里只保留不吸附的
            // 约束（缩放/倾斜夹紧），也不显示对齐参考线。
            this.constrainEditorTransforms(event, { snap: false })
            this.clearAlignmentGuides()
          }
        }
        // Native transforms are already visible in Leafer. Coalesce selector
        // repainting to one browser frame instead of forcing a render for
        // every pointer event.
        this.scheduleRender()
        // 无指针手势的变换没有 pointerup 来收尾。
        // - **方向键**：按住连发要合并成一笔（ARROW-REPEAT-01）⇒ 推迟到 keyup/兜底超时再提交；
        // - 其它（程序化 simulate 等）：保持 ENGINE-PHANTOM-01 的立即提交语义。
        if (!pointerGesture) {
          if (this.arrowKeyHeld) this.extendNonPointerBurst()
          else this.finishNonPointerInteraction()
        }
      })
    }
  }

  /**
   * 遮罩画笔预览点：把事件坐标换算到 **Pen 的本地坐标系（= 画布坐标）**。
   *
   * 为什么不能用 `getPagePoint()`：它返回 `leafer.zoomLayer`（= `tree`）的内部坐标，
   * 也就是**文档坐标**；而 Pen 挂在 `sky` 层，`sky` 不在 viewport 的 zoom/pan 世界变换里
   * （`leafer.zoom()` 与 `zoomLayer.x/y = pan` 只作用于 tree）。两者相差整个视口变换，
   * 于是预览会随 pan/zoom 漂移、粗细也不随缩放变化。
   *
   * 换算一律走 Leafer 官方入口 `UIEvent.getInnerPoint(relative)`（内部是
   * `Leaf.worldToInner`）：事件自身携带 world 坐标，Pen 的 worldTransform 逆变换即可得到
   * Pen 本地坐标；Pen 无自身位移时它等于画布坐标。绝不手写 `(client - pan)/zoom` 之类的补偿。
   */
  private maskBrushPreviewPoint(event: LeaferNative | undefined): Point | undefined {
    if (!event) return undefined
    const local = this.brushPen ? event.getInnerPoint?.(this.brushPen) : undefined
    // 兼容最小化事件实现：事件自身就是 world 坐标（= 画布坐标），可直接使用。
    const x = Number(local?.x ?? event.x)
    const y = Number(local?.y ?? event.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined
    return { x, y }
  }

  private bindLeaferEvents(leafer: LeaferNative): void {
    // 交互事件拿到的是 world 坐标；需要文档坐标时用官方 `getPagePoint()`（tree 内部坐标），
    // 需要画布坐标（sky 层里的 Pen）时用 `maskBrushPreviewPoint()` —— 两者不能混用。
    leafer.on?.('drag.start', (event: LeaferNative) => {
      /*
       * 任何拖拽开始时都关掉选框渲染。
       *
       * 之前只在"拖单个对象 / 拖组内元素"两条分支里压制，而拖**整个选区**
       * 走的是 Leafer Editor 自己的路径，不经过那两条，框照样画出来并滞后。
       * 挂在 leafer 级的 drag.start 上才覆盖全部情形。
       */
      this.setSelectorRendering(false)
      if (this.drawingTool) {
        if (this.drawingTool === 'text') {
          const point = event?.getPagePoint?.()
          // 绘制模式下 Leafer 的 target 可能是根节点；再用官方 pick 做一次兜底命中。
          const canonical = point ? { x: Number(point.x), y: Number(point.y) } : undefined
          const targetLayerId = (canonical ? this.hitTestText(canonical)[0]?.layerId : undefined)
            ?? event?.target?.data?.layerId
            ?? (canonical ? this.hitTest(canonical)[0]?.layerId : undefined)
          const targetLayer = typeof targetLayerId === 'string' ? this.document?.layers[targetLayerId] : undefined
          const object = typeof targetLayerId === 'string' ? this.objectsByLayerId.get(targetLayerId) : undefined
          if (targetLayer?.type === 'text' && object && point) {
            // 文本工具点在已有文本上：选中并拖拽该文本，不创建新文本。
            this.syncSelection([targetLayer.id])
            this.textPointerDrag = {
              layerId: targetLayer.id,
              object,
              startX: Number(object.x),
              startY: Number(object.y),
              pointerX: Number(point.x),
              pointerY: Number(point.y),
            }
            this.textTapConsumed = true
            this.startNativeInteraction('move', [targetLayer.id])
            return
          }
        }
        this.startDrawingElement(event)
        return
      }
      if (this.interactionMode === 'mask-brush') {
        if (!this.canStartMaskBrush()) return
        // **画布坐标**（sky/Pen 本地坐标系），而不是 `getPagePoint()` 的文档坐标：
        // 预览 Pen 挂在 sky 层，sky 不在 viewport 的 zoom/pan 变换里（zoomLayer === tree）。
        const point = this.maskBrushPreviewPoint(event)
        if (!point || !this.brushPen) return
        const style = this.maskBrushStyle
        this.brushPen.pathElement?.set?.({
          stroke: style.target === 'normal'
            ? this.drawingStyle.fill
            : MASK_BRUSH_PREVIEW_COLOR[style.mode] ?? MASK_BRUSH_PREVIEW_COLOR.erase,
          // 半径是文档像素；Pen 在画布坐标里，所以屏幕粗细要乘当前缩放。
          strokeWidth: maskBrushPreviewStrokeWidth(style.radius, this.viewport.zoom),
          opacity: style.opacity,
        })
        // `clearPath()` 是 PathCreator 的官方清空入口（= beginPath()）；
        // `Pen` 上**没有** `clear()`，原来那行 `pen.clear?.()` 是静默空操作，
        // 会让上一次笔画的点一直留在 path 里。
        this.brushPen.clearPath?.()
        this.brushPen.moveTo?.(point.x, point.y)
        this.brushPen.visible = true
        // 不要再调用整舞台 forceRender()：官方 Pen 已经自绘。
        // PathCreator.moveTo() 内部调用 this.paint()，Pen.paint() 再调用
        // pathElement.forceUpdate('path')（@leafer-ui/display/src/Pen.ts:36-39），
        // 由 Leafer 的布局管线产出**增量**重绘块
        // （Renderer.__onLayoutEnd → addBlock(item.updatedBounds)，
        // @leafer/renderer/src/Renderer.ts:160-166 partRender/clipRender）。
        // 显式 leafer.forceRender() 不带 bounds 时会 addBlock(canvas.bounds)
        // （@leafer-ui/display/src/Leafer.ts:207-213），把三个图层整块清屏重绘，
        // 拖拽期间逐帧触发即为用户报障的闪烁。
        return
      }
      const targetLayerId = event?.target?.data?.layerId
      const document = this.document
      const point = event?.getPagePoint?.()
      if (!document || typeof targetLayerId !== 'string' || !point) return
      const groupId = this.resolveCanvasSelectionLayerId(targetLayerId)
      if (groupId === targetLayerId || !this.selectedLayerIds.includes(groupId)) return
      const groupObject = this.objectsByLayerId.get(groupId)
      const childObject = this.objectsByLayerId.get(targetLayerId)
      if (!groupObject || !childObject) return
      this.groupPointerDrag = {
        groupId,
        groupObject,
        childObject,
        childX: Number(childObject.x),
        childY: Number(childObject.y),
        groupX: Number(groupObject.x),
        groupY: Number(groupObject.y),
        pointerX: Number(point.x),
        pointerY: Number(point.y),
      }
      this.suspendEditorForNativeDrag()
      this.startNativeInteraction('move', [groupId])
    })
    leafer.on?.('drag', (event: LeaferNative) => {
      if (this.textPointerDrag) {
        const point = event?.getPagePoint?.()
        if (!point) return
        const drag = this.textPointerDrag
        drag.object.x = drag.startX + (Number(point.x) - drag.pointerX) / this.viewport.zoom
        drag.object.y = drag.startY + (Number(point.y) - drag.pointerY) / this.viewport.zoom
        this.scheduleRender()
        return
      }
      if (this.drawingPreview) {
        this.updateDrawingElement(event)
        return
      }
      if (this.interactionMode === 'mask-brush') {
        if (!this.brushPen?.visible) return
        const point = this.maskBrushPreviewPoint(event)
        if (!point) return
        this.brushPen.lineTo?.(point.x, point.y)
        // 同 drag.start：Pen.lineTo() 已触发官方增量重绘，无需整舞台 forceRender()。
        return
      }
      const drag = this.groupPointerDrag
      const point = event?.getPagePoint?.()
      if (!drag || !point) return
      drag.childObject.x = drag.childX
      drag.childObject.y = drag.childY
      drag.groupObject.x = drag.groupX + (Number(point.x) - drag.pointerX) / this.viewport.zoom
      drag.groupObject.y = drag.groupY + (Number(point.y) - drag.pointerY) / this.viewport.zoom
      this.constrainObjectTransform(drag.groupObject, drag.groupId, { snap: false })
      this.updateAlignmentGuides([drag.groupObject])
      /*
       * 拖动期间逐帧压住编辑器选框。
       *
       * 开始拖动时已经把它设为不可见，但 Leafer 的 Editor 在自身的拖拽流程里
       * 会重新把自己显示出来——那个框是按**上一次同步的位置**画的，于是看起来
       * 比元素慢半拍。这里每帧再压一次，松手由 restoreEditorAfterNativeDrag 恢复。
       */
      this.keepEditorHiddenWhileDragging()
      this.scheduleRender()
    })
    leafer.on?.('drag.end', (event: LeaferNative) => {
      /*
       * 恢复框之前先让 Editor 重新绑定 target。
       *
       * 只在 drag.start 关渲染、drag.end 打开渲染是不够的：Editor 内部的 target
       * 仍持有拖动**前**的包围盒，于是框会带着一个固定偏移出现在旧位置。
       * 重新 select + update 后，框才落到元素当前的位置。
       */
      this.resyncEditorTarget()
      this.setSelectorRendering(true)
      if (this.textPointerDrag) {
        const drag = this.textPointerDrag
        this.textPointerDrag = undefined
        this.commitTransform(drag.object, drag.layerId)
        this.clearAlignmentGuides()
        this.nativeInteractionActive = false
        window.setTimeout(() => { this.textTapConsumed = false }, 0)
        return
      }
      if (this.drawingPreview) {
        this.finishDrawingElement(event)
        return
      }
      if (this.interactionMode === 'mask-brush') {
        this.clearMaskBrushPreview()
        return
      }
      if (this.groupPointerDrag) {
        const drag = this.groupPointerDrag
        drag.childObject.x = drag.childX
        drag.childObject.y = drag.childY
        this.commitTransform(drag.groupObject, drag.groupId)
        this.groupPointerDrag = undefined
        this.clearAlignmentGuides()
        this.nativeInteractionActive = false
        this.restoreEditorAfterNativeDrag()
        return
      }
      const target = event?.target
      if (!target?.data?.layerId && !this.isEditorTarget(target)) {
        // Leafer's native EditSelect owns the marquee geometry. Convert its
        // bounds and the native object bounds through the same viewport matrix
        // once, then mirror the result into canvasforge's document selection.
        this.selectLayersInNativeMarquee()
        return
      }
      if (this.isEditorTarget(target)) {
        this.commitEditorTransforms()
        this.clearAlignmentGuides()
        this.nativeInteractionActive = false
        return
      }
      this.syncNativeEditorSelection()
    })
    leafer.on?.('tap', (event: LeaferNative) => {
      // 遮罩画笔以**文档选择**作为绘制目标；画笔手势期间 Leafer 的 tap 会把
      // 命中路径落到 leafer 根节点（画笔模式下 tree.hitChildren=false），
      // 从而走到下面的 syncSelection([]) 把目标清空，导致后续笔画无目标。
      // 画笔模式自己拥有该手势，直接吞掉 tap。
      if (this.interactionMode === 'mask-brush') return
      if (this.textTapConsumed) {
        this.textTapConsumed = false
        return
      }
      if (this.drawingTool === 'text') {
        const point = event?.getPagePoint?.()
        if (point && this.document) {
          // 文本区域内单击：选中已有文本，不落新文本（字形之外的 bbox 也算文本区域）。
          const textHit = this.hitTestText({ x: Number(point.x), y: Number(point.y) })[0]
          if (textHit?.layerId) {
            this.syncSelection([textHit.layerId])
            return
          }
          this.drawingPreview?.remove?.()
          this.drawingPreview = undefined
          this.drawingBounds = undefined
          this.commitDrawingElement('text', {
            x: Number(point.x),
            y: Number(point.y),
            width: 160,
            height: Math.max(32, Math.ceil(this.drawingStyle.fontSize * 1.5)),
          })
          return
        }
      }
      const target = event?.target
      if (target?.data?.layerId || this.isEditorTarget(target)) return
      this.clearAlignmentGuides()
      this.syncSelection([])
    })
  }

  private startDrawingElement(event: LeaferNative): void {
    const tool = this.drawingTool
    const point = event?.getPagePoint?.()
    if (!tool || !point) return
    const ui = requireUiClasses()
    const common = {
      x: point.x,
      y: point.y,
      width: 1,
      height: 1,
      fill: this.drawingStyle.fill,
      ...(tool === 'text' || this.drawingStyle.strokeWidth <= 0 ? {} : { stroke: this.drawingStyle.stroke, strokeWidth: this.drawingStyle.strokeWidth }),
      hittable: false,
      editable: false,
      data: { canvasforgeDrawingPreview: true },
    }
    this.drawingPreview = tool === 'ellipse'
      ? new ui.Ellipse(common)
      : tool === 'text'
        ? new ui.Text({ ...common, text: 'Text', fontFamily: 'Arial', fontSize: this.drawingStyle.fontSize, textAlign: 'left' })
        : tool === 'triangle'
          ? new ui.Polygon({ ...common, points: [0, 0, 1, 0, 0.5, 1] })
          : tool === 'polygon'
            ? new ui.Polygon({ ...common, points: regularPolygonPoints(1, 1, 6) })
            : new ui.Rect(tool === 'line' ? { ...common, height: Math.max(2, this.drawingStyle.strokeWidth) } : common)
    this.drawingBounds = undefined
    this.requireTree().add(this.drawingPreview)
    this.requireLeafer().forceRender()
  }

  private updateDrawingElement(event: LeaferNative): void {
    const bounds = event?.getPageBounds?.()
    if (!this.drawingPreview || !bounds) return
    this.drawingBounds = bounds
    // Leafer's official draw-mode example uses DragEvent.getPageBounds()
    // directly to update the live element while dragging.
    this.drawingPreview.set?.(bounds)
    this.scheduleRender()
  }

  private finishDrawingElement(event: LeaferNative): void {
    this.updateDrawingElement(event)
    const tool = this.drawingTool
    const preview = this.drawingPreview
    const bounds = this.drawingBounds
    this.drawingPreview = undefined
    this.drawingBounds = undefined
    preview?.remove?.()
    if (!tool || !bounds || !this.document) {
      this.requireLeafer().forceRender()
      return
    }

    this.commitDrawingElement(tool, bounds)
  }

  private commitDrawingElement(tool: Exclude<LeaferDrawingTool, null>, bounds: LeaferNative): void {
    if (!this.document) return
    const width = Math.max(1, Math.round(Number(bounds.width)))
    const height = Math.max(1, Math.round(Number(bounds.height)))
    const id = `layer-draw-${Date.now()}-${++this.drawingId}`
    const layer: EditorLayer = tool === 'text'
      ? {
          id, type: 'text', name: 'Text', parentId: null, visible: true, locked: false,
          opacity: 1, blendMode: 'source-over', size: { width, height },
          transform: { x: Number(bounds.x), y: Number(bounds.y), scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
          text: 'Text', fontFamily: 'Arial', fontSize: this.drawingStyle.fontSize, fill: { kind: 'solid', color: this.drawingStyle.fill }, align: 'left',
        }
      : {
          id, type: 'shape', name: (tool && SHAPE_TOOL_NAMES[tool]) ?? 'Shape', parentId: null,
          visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width, height },
          transform: { x: Number(bounds.x), y: Number(bounds.y), scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
          shape: tool, fill: { kind: 'solid', color: this.drawingStyle.fill },
          ...(this.drawingStyle.strokeWidth > 0 ? { stroke: { kind: 'solid' as const, color: this.drawingStyle.stroke }, strokeWidth: this.drawingStyle.strokeWidth } : {}), radius: 0,
        }
    this.emit('interactionCommitted', {
      label: `Draw ${tool}`,
      patches: [
        { op: 'add', path: ['layers', id], value: layer },
        { op: 'replace', path: ['rootLayerIds'], value: [...this.document.rootLayerIds, id] },
      ],
    })
    this.setSelection([id])
    this.requireLeafer().forceRender()
  }

  /**
   * 编辑器是否可以接管画布指针。
   *
   * 这是**唯一**的判定入口：选择模式、没有图形绘制工具、当前工具不独占指针。
   * `setInteractionMode` / `setDrawingTool` / `setToolOwnsPointer` / `setSelection`
   * 都只能通过 `syncTreeHitTesting()` 间接使用它，避免四处各算一套后互相覆盖。
   */
  private editorInteractive(): boolean {
    return this.interactionMode === 'select' && this.drawingTool === null && !this.toolOwnsPointer
  }

  /**
   * 单点维护文档树与编辑器的命中开关。
   *
   * 遮罩画笔必须让 Leafer 继续收到 pointer 流 —— Pen 预览依赖 Leafer 自己的
   * `pointer.down` → `drag.start/drag` 事件（官方 Pen 的 `moveTo/lineTo` 内部就是
   * 通过 `PathCreator.paint()` 自绘，不会因为外部少调用 forceRender 而失效）。
   * 但文档树不能让出命中目标：否则 Leafer 原生 Dragger 会把当前选中的图像图层
   * 当成拖拽对象，画笔手势会连带把文档图像拖走。
   * `hitChildren` 是 Leafer 官方提供的“整层不参与命中”开关（`@leafer-ui/display`
   * 的 Branch.hitChildren；`pick()` 命中该层自身而不是子对象）。
   */
  private syncTreeHitTesting(): void {
    /*
     * 画布与编辑器是否把指针交给图层。
     *
     * 只关 hitChildren 时，选中框那层仍能接收指针并拖动图层——工具自己的手势
     * 和"拖图"就会同时发生。所以 editor 与 tree 必须用同一个判定。
     */
    const objectsInteractive = this.editorInteractive()
    if (this.editor) {
      this.editor.visible = objectsInteractive
      this.editor.hittable = objectsInteractive
    }
    // 绘制模式需要 Leafer 的 drag 事件有命中路径；编辑器已经退场，不会误选。
    const childrenHittable = objectsInteractive || this.drawingTool !== null
    const tree = this.tree
    if (tree) tree.hitChildren = childrenHittable
    if (this.frame) this.frame.hitChildren = childrenHittable
  }

  private canStartMaskBrush(): boolean {
    const layerId = this.selectedLayerIds.length === 1 ? this.selectedLayerIds[0] : undefined
    const layer = layerId ? this.document?.layers[layerId] : undefined
    if (layer?.type !== 'image') return false
    return this.maskBrushStyle.target === 'normal' || Boolean(layer.mask?.assetId && layer.mask.enabled !== false)
  }

  private isEditorTarget(target: LeaferNative | undefined): boolean {
    let current = target
    while (current) {
      if (current === this.editor) return true
      current = current.parent
    }
    return false
  }

  private hasGroupAncestor(document: EditorDocument, layerId: string): boolean {
    let parentId = document.layers[layerId]?.parentId ?? null
    while (parentId !== null) {
      if (document.layers[parentId]?.type === 'group') return true
      parentId = document.layers[parentId]?.parentId ?? null
    }
    return false
  }

  private resolveCanvasSelectionLayerId(layerId: string): string {
    const document = this.document
    if (!document) return layerId
    let current = document.layers[layerId]
    let owner = layerId
    while (current?.parentId !== null && current?.parentId !== undefined) {
      const parent = document.layers[current.parentId]
      if (!parent || parent.type !== 'group') break
      owner = parent.id
      current = parent
    }
    return owner
  }

  private syncNativeEditorSelection(): void {
    const editor = this.editor
    if (!editor) return
    const selectedItems = editor.list ?? editor.leafList?.list ?? []
    const layerIds = (Array.isArray(selectedItems) ? selectedItems : [selectedItems]).flatMap((item: LeaferNative) => {
      const layerId = item?.data?.layerId
      return typeof layerId === 'string' ? [layerId] : []
    })
    this.syncSelection(layerIds)
  }

  private selectLayersInNativeMarquee(): void {
    const bounds = this.editor?.selector?.bounds
    const document = this.document
    if (!bounds || !document) return
    const selection = normalizeBounds({
      // selector.bounds and worldBoxBounds are both reported in Leafer's
      // rendered coordinate space. They already include the zoomLayer
      // transform, so comparing them in document coordinates would apply
      // pan/zoom twice and shift the marquee away from the objects.
      x: Number(bounds.x),
      y: Number(bounds.y),
      width: Number(bounds.width),
      height: Number(bounds.height),
    })
    const selectedIds = document.rootLayerIds.filter((layerId) => {
      const object = this.objectsByLayerId.get(layerId)
      if (!object || isLayerEffectivelyLocked(document, layerId)) return false
      const objectBounds = object.worldBoxBounds ?? object.getBounds?.('box')
      if (!objectBounds) return false
      const candidate = normalizeBounds({
        x: Number(objectBounds.x),
        y: Number(objectBounds.y),
        width: Number(objectBounds.width),
        height: Number(objectBounds.height),
      })
      return intersects(selection, candidate)
    })
    /*
     * 框选路径不负责"清空"。
     *
     * 拖动物体松手时 pointerup 的 target 是画布根节点，也会走到这里；此时算出的
     * 交集常常为空，于是把用户刚选中的图层清掉——表现就是"拖一下图层，选中没了"。
     * 真正该清空的场景（点空白处）由 tap 路径处理，这里只在框到东西时才更新选区。
     */
    if (selectedIds.length === 0 && this.selectedLayerIds.length > 0) return
    this.setSelection(selectedIds)
  }

  private syncSelection(ids: readonly string[]): void {
    const selected = new Set(ids)
    this.selectedLayerIds = [...ids]
    for (const [layerId, object] of this.objectsByLayerId) {
      object.selected = selected.has(layerId)
      const layer = this.document?.layers[layerId]
      const locked = layer ? isLayerEffectivelyLocked(this.document!, layerId) : true
      const groupOwnsPointer = layer?.type !== 'group' && this.document
        ? this.hasGroupAncestor(this.document, layerId)
        : false
      object.hittable = !locked && !groupOwnsPointer
      object.draggable = !locked && !groupOwnsPointer
      object.selectable = !locked && !groupOwnsPointer
    }
    this.emit('selectionChanged', { layerIds: [...ids] })
    this.requireLeafer().forceRender()
  }

  private startNativeInteraction(
    mode: 'move' | 'resize' | 'rotate' | 'skew',
    layerIds: readonly string[],
  ): void {
    if (this.nativeInteractionActive) return
    this.nativeInteractionActive = true
    this.emit('interactionStarted', { mode, layerIds: [...layerIds] })
  }

  /**
   * 当前是否存在**指针手势**。证据来自 Leafer 自己的 interaction 状态，而不是 React 层的事件
   * 监听（FIX-P2-1 的 provider 守卫只是行为保持的止血，本卡的根因在引擎桥）：
   *
   * - `pointerDown()` 会设置 `interaction.downData`，`pointerUp()` 在校验后先清空它再派发
   *   `pointer.up`（`@leafer-ui/interaction/src/Interaction.ts`），所以 `downData` 非空
   *   == 指针正按着；
   * - `Dragger.dragging` 覆盖指针拖拽期间（含拖出画布）。
   *
   * 方向键走的是 `EditBox.onArrow()` → `TransformTool.move()`（同文件 `display/EditBox.ts`），
   * 没有 pointerdown，因此两者都为假 —— 这正是无指针手势的官方判据。
   */
  private isPointerGestureActive(): boolean {
    const interaction = this.requireLeafer().interaction as
      | { downData?: unknown; dragging?: boolean }
      | undefined
    return Boolean(interaction?.downData) || Boolean(interaction?.dragging)
  }

  /**
   * 无指针手势的变换（方向键 / 程序化 simulate）收尾 —— 本卡根因修复。
   *
   * 问题：Leafer 的 `TransformTool.move()` 对方向键同样派发 `editor.move`，而这类变换没有
   * pointerup 可以收尾。`startNativeInteraction()` 打开的交互于是永远等不到
   * `interactionCommitted`，下游会留下一个 0 补丁的"幻影事务"，并把手势拖拽的补丁吞进去。
   *
   * 产品决策（方案 a）：方向键移动应当是**一步可撤销编辑**。因此这里立即提交：
   * 补丁经 `interactionCommitted` 交给下游（下游按原子命令入 History，Undo/Redo 精确）；
   * 即使约束/夹紧后没有产生补丁，也补发一次空提交来平衡 start/commit 生命周期
   * （空事务不会进 History，见 `TransactionManager.commitTransaction`）。
   */
  private finishNonPointerInteraction(): void {
    const committed = this.commitEditorTransforms({ snap: false })
    if (!committed) this.emit('interactionCommitted', { patches: [] })
    this.nativeInteractionActive = false
    this.clearAlignmentGuides()
  }

  /**
   * 键盘 burst 的物理生命周期监听（ARROW-REPEAT-01）。
   *
   * burst 边界以**物理按键**为准：
   *  - 方向键 `keydown`（含自动重复）⇒ 标记按住 + 刷新兜底定时器；
   *  - 方向键 `keyup` ⇒ 收尾提交（这是"按住连发 = 一笔"的结束条件）；
   *  - 任何**非方向键** `keydown`（如 Cmd/Ctrl+Z、Delete）⇒ 先收尾，避免与别的命令交错；
   *  - 窗口 `blur` ⇒ 收尾（keyup 收不到时不能把事务悬空）；
   *  - 容器 `pointerdown` ⇒ **捕获阶段**先收尾，保证"先方向键再拖拽"时拖拽独立成笔。
   *
   * 没有异步兜底：burst 的收尾全部是同步触发（见 `extendNonPointerBurst` 的注释）。
   */
  private bindBurstLifecycle(container: HTMLElement): void {
    this.unbindBurstLifecycle()
    const doc = container.ownerDocument
    const view = doc.defaultView
    if (!view) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (ARROW_KEYS.has(event.key)) {
        this.arrowKeyHeld = true
        return
      }
      // 其它按键可能触发 Undo/删除/工具切换：先收尾并**退出按键态**。
      this.arrowKeyHeld = false
      this.flushNonPointerBurst()
    }
    const onKeyUp = (event: KeyboardEvent): void => {
      if (!ARROW_KEYS.has(event.key)) return
      // 关键：keyup 后必须清掉按键态，否则之后的投影/程序化 editor.move 会被误判为 burst 延续。
      this.arrowKeyHeld = false
      this.flushNonPointerBurst()
    }
    const onBlur = (): void => {
      this.arrowKeyHeld = false
      this.flushNonPointerBurst()
    }
    const onPointerDown = (): void => {
      // 指针按下意味着一笔新的手势开始：未决 burst 必须先提交。
      this.arrowKeyHeld = false
      this.flushNonPointerBurst()
    }
    doc.addEventListener('keydown', onKeyDown, true)
    doc.addEventListener('keyup', onKeyUp, true)
    doc.addEventListener('pointerdown', onPointerDown, true)
    view.addEventListener('blur', onBlur)
    this.burstLifecycle = { document: doc, view, onKeyDown, onKeyUp, onBlur, onPointerDown }
  }

  private unbindBurstLifecycle(): void {
    const lifecycle = this.burstLifecycle
    if (!lifecycle) return
    lifecycle.document.removeEventListener('keydown', lifecycle.onKeyDown, true)
    lifecycle.document.removeEventListener('keyup', lifecycle.onKeyUp, true)
    lifecycle.document.removeEventListener('pointerdown', lifecycle.onPointerDown, true)
    lifecycle.view.removeEventListener('blur', lifecycle.onBlur)
    this.burstLifecycle = undefined
    this.arrowKeyHeld = false
    this.flushNonPointerBurst()
  }

  /**
   * 方向键变换：把本次位移并入当前 burst（不提交）。
   *
   * **没有兜底定时器**（V1）：定时器是这里唯一的异步源，可能在 Undo/Redo 投影之后、
   * 切层之后或断言取样之间偷偷 emit 一次，造成"多一笔/哈希错位"且随负载漂移。
   * burst 的收尾全部走**同步触发**：方向键 keyup、非方向键 keydown（含 Cmd/Ctrl+Z）、
   * pointerdown（捕获）、窗口 blur、replaceDocument、applyPatches、setSelection、unmount。
   * 万一 keyup 丢失（极端情形），上述任一后续交互都会先收尾，最坏情况是那次位移并入下一笔。
   */
  private extendNonPointerBurst(): void {
    this.nonPointerBurstOpen = true
  }

  /**
   * 收尾当前 burst：**一次** `interactionCommitted` 带走整段连发的位移 ⇒ 下游一笔 History。
   * 无位移时不产生补丁（`finishNonPointerInteraction` 会补空提交平衡 start/commit，空事务不入 History）。
   */
  private flushNonPointerBurst(): void {
    if (!this.nonPointerBurstOpen) return
    // 收尾本身会让下游 applyPatches 重入进来（我们也挂了 flush）；必须屏蔽，否则会在
    // 提交过程中再 flush 一次，产生重复提交并让 Undo/Redo 的历史错位。
    if (this.committingBurst) return
    this.nonPointerBurstOpen = false
    this.committingBurst = true
    try {
      this.finishNonPointerInteraction()
    } finally {
      this.committingBurst = false
    }
  }

  /**
   * 拖动帧里维持编辑器选框隐藏。
   *
   * 与 suspend 的区别：suspend 只在开始时调用一次，而 Editor 会在自身拖拽流程里
   * 把 visible 改回 true，画出一个落后于元素的框。逐帧压制才是稳定的。
   */
  /**
   * 拖动帧里压住选框。
   *
   * 实测 `editor.visible` 全程是 false，框却仍在画面上——画框的是 app 上的
   * `selector`（Editor 内部的独立对象），它不跟随 editor.visible。
   * 所以这里同时压 selector，松手由 restoreEditorAfterNativeDrag 恢复。
   */
  /**
   * 开/关选框渲染。
   *
   * `mergeConfig.selector` 是渲染层的门；`selector.visible` 会被 Leafer 在同一帧
   * 改回去，只设它不够。两者一起改，且在 leafer 级的 drag.start/drag.end 上统一
   * 调用，避免依赖某条拖动分支。
   */
  /**
   * 让 Editor 重新绑定当前选区并重算包围盒。
   *
   * Editor 的 target 是对象引用；场景重建或拖动提交后它可能仍指向旧状态，
   * 表现为选框带着固定偏移出现在旧位置。
   */
  private resyncEditorTarget(): void {
    const editor = this.editor
    if (!editor) return
    const objects = this.selectedLayerIds.flatMap((id) => {
      const object = this.objectsByLayerId.get(id)
      return object ? [object] : []
    })
    if (objects.length === 0) return
    this.suppressEditorSelection = true
    try {
      this.withTreeHitTesting(() => editor.select?.(objects))
    } finally {
      this.suppressEditorSelection = false
    }
    editor.update?.()
  }

  private setSelectorRendering(enabled: boolean): void {
    const editor = this.editor as unknown as {
      mergeConfig?: { selector?: boolean }
      app?: { selector?: { visible?: boolean } }
    } | undefined
    if (!editor) return
    if (editor.mergeConfig) editor.mergeConfig.selector = enabled
    const selector = editor.app?.selector
    if (selector && selector.visible !== enabled) selector.visible = enabled
  }

  private keepEditorHiddenWhileDragging(): void {
    const editor = this.editor as unknown as {
      visible?: boolean
      mergeConfig?: { selector?: boolean }
      app?: { selector?: { visible?: boolean } }
    } | undefined
    if (!editor) return
    if (editor.visible === true) editor.visible = false
    /*
     * 关掉 selector 的**绘制开关**，而不只是 visible。
     *
     * visible 会被 Leafer 的拖拽流程在同一帧里重新置回 true，谁先谁后取决于
     * 监听顺序——实测这样仍会漏出一帧旧位置，表现为"框慢半拍"。
     * mergeConfig.selector 是渲染层的门，关掉之后它根本不画。
     */
    this.setSelectorRendering(false)
  }

  private suspendEditorForNativeDrag(): void {
    if (!this.editor) return
    this.editor.visible = false
    this.editor.hittable = false
  }

  /**
   * Leafer's EditSelect.checkDeepSelect() walks up from every selected leaf and
   * calls openGroup() on each ancestor whose `hitChildren` is false, recording
   * it in `openedGroupList`. A later checkOpenedGroups() closes those entries,
   * writing `hitChildren = false` back.
   *
   * The root tree layer is not a document Group, so if it is captured by that
   * walk (which happens while a drawing/pan tool has temporarily disabled
   * `tree.hitChildren`) it stays non-hittable forever: no object can be clicked,
   * no marquee can run, while `editor.target` keeps flipping to null.
   *
   * Keep the tree layer hittable for the duration of every editor target change
   * so the walk stops at the root, then restore the tool policy.
   */
  private withTreeHitTesting<T>(run: () => T): T {
    const tree = this.tree
    const previous: unknown = tree?.hitChildren
    if (tree) tree.hitChildren = true
    try {
      return run()
    } finally {
      if (tree && typeof previous === 'boolean') tree.hitChildren = previous
    }
  }

  private restoreEditorAfterNativeDrag(): void {
    if (!this.editor) return
    // Mirror setSelection: the editor stays enabled in select mode; an empty
    // selection is represented by target = null, not by disabling the editor.
    const active = this.interactionMode === 'select'
    this.editor.visible = active
    this.editor.hittable = active
    // 拖动期间压住的 selector 也要恢复，否则松手后再也看不到框。
    const editorShape = this.editor as unknown as {
      mergeConfig?: { selector?: boolean }
      app?: { selector?: { visible?: boolean } }
    }
    if (editorShape.mergeConfig) editorShape.mergeConfig.selector = true
    const selector = editorShape.app?.selector
    if (selector) selector.visible = active
    if (active) {
      this.suppressEditorSelection = true
      try {
        this.withTreeHitTesting(() => this.editor?.select?.(this.selectedLayerIds.flatMap((id) => {
          const object = this.objectsByLayerId.get(id)
          return object ? [object] : []
        })))
      } finally {
        this.suppressEditorSelection = false
      }
      this.editor.update?.()
    }
    this.requireLeafer().forceRender()
  }

  private canApplyPatchIncrementally(
    document: EditorDocument,
    patch: DocumentPatch,
  ): boolean {
    if (patch.op === 'remove' || patch.path[0] !== 'layers' || typeof patch.path[1] !== 'string') return false
    const layer = document.layers[patch.path[1]]
    const object = this.objectsByLayerId.get(patch.path[1])
    if (!layer || !object) return false
    const visual = this.visualObjectsByLayerId.get(patch.path[1]) ?? object
    return patch.path.length === 3
      && (patch.path[2] === 'transform' || patch.path[2] === 'opacity'
        || patch.path[2] === 'visible' || patch.path[2] === 'locked'
        || patch.path[2] === 'blendMode'
        || (patch.path[2] === 'strokeWidth' && layer.type === 'shape')
        || (patch.path[2] === 'size' && layer.type !== 'group' && visual === object)
        || (patch.path[2] === 'fill' && (layer.type === 'shape' || layer.type === 'text' || layer.type === 'background'))
        || (patch.path[2] === 'stroke' && layer.type === 'shape')
        || (patch.path[2] === 'radius' && layer.type === 'shape')
        || (patch.path[2] === 'fontSize' && layer.type === 'text' && visual.tag === 'Text')
        || (patch.path[2] === 'fontFamily' && layer.type === 'text' && visual.tag === 'Text')
        || (patch.path[2] === 'align' && layer.type === 'text' && visual.tag === 'Text')
        || (patch.path[2] === 'text' && layer.type === 'text' && visual.tag === 'Text')
        || (patch.path[2] === 'pathData' && layer.type === 'shape' && visual.tag === 'Path'))
  }

  /**
   * 刷新编辑框，使其贴合当前选中元素。
   *
   * `updateEditBox()` 内部会先 simulate 多选代理再 update，是文档给出的
   * "多选对齐后"入口；老版本或测试替身没有该方法时退回 `update()`。
   */
  private callEditorUpdateEditBox(): void {
    const editor = this.editor as unknown as {
      updateEditBox?: () => void
      update?: () => void
    } | undefined
    if (!editor) return
    if (typeof editor.updateEditBox === 'function') editor.updateEditBox()
    else editor.update?.()
  }

  private scheduleRender(updateEditor = true, forceRender = true): void {
    this.renderNeedsEditorUpdate ||= updateEditor
    this.renderNeedsForce ||= forceRender
    if (this.renderFrame !== null) return
    this.renderFrame = scheduleRender(() => {
      this.renderFrame = null
      /*
       * 用 updateEditBox 而不是 update。
       *
       * Leafer 文档：`update()` 只重算布局/样式；`updateEditBox()` 才是
       * "手动更新编辑框，使其贴合元素，一般用于多选元素对齐后操作"。
       * 拖动与选择变化后要让框贴合元素，必须走后者。
       */
      if (this.renderNeedsEditorUpdate) this.callEditorUpdateEditBox()
      this.renderNeedsEditorUpdate = false
      const shouldForceRender = this.renderNeedsForce
      this.renderNeedsForce = false
      /*
       * 帧回调可能在 unmount 之后才执行（rAF 已排队，组件先卸载）。
       * 此时实例已不存在，丢弃这一帧是正确的；不要为了"一定画出来"去 requireLeafer()，
       * 那只会把错误抛进宿主控制台。
       */
      if (shouldForceRender && this.leafer) this.leafer.forceRender()
    })
  }

  private commitTransform(object: LeaferNative, layerId: string): void {
    const layer = this.document?.layers[layerId]
    if (!layer) return
    const snap = layer.type !== 'group'
    this.constrainObjectTransform(object, layerId, { snap })
    const patch = this.createTransformPatch(object, layerId, layer, { snap })
    if (!patch) return
    const patches: DocumentPatch[] = [patch]
    if (layer.type === 'group' && patch.op === 'replace') {
      const nextTransform = patch.value as typeof layer.transform
      const deltaX = nextTransform.x - layer.transform.x
      const deltaY = nextTransform.y - layer.transform.y
      if (deltaX !== 0 || deltaY !== 0) {
        for (const descendantId of this.collectDescendantLayerIds(layer)) {
          const descendant = this.document?.layers[descendantId]
          if (!descendant) continue
          patches.push({
            op: 'replace',
            path: ['layers', descendantId, 'transform'],
            value: {
              ...descendant.transform,
              x: descendant.transform.x + deltaX,
              y: descendant.transform.y + deltaY,
            },
          })
        }
      }
    }
    this.emit('interactionCommitted', { patches })
  }

  private collectDescendantLayerIds(layer: Extract<EditorDocument['layers'][string], { type: 'group' }>): string[] {
    const document = this.document
    if (!document) return []
    const ids: string[] = []
    const visit = (layerId: string): void => {
      const child = document.layers[layerId]
      if (!child) return
      ids.push(child.id)
      if (child.type === 'group') {
        for (const childId of child.childIds) visit(childId)
      }
    }
    for (const childId of layer.childIds) visit(childId)
    return ids
  }

  /** 返回是否真的产生了补丁（供无指针手势的收尾判断是否需要补一次空提交）。 */
  private commitEditorTransforms(options: { snap?: boolean } = {}): boolean {
    const document = this.document
    const editor = this.editor
    if (!document || !editor) return false
    const items = editor.list ?? editor.leafList?.list ?? []
    const selectedItems = (Array.isArray(items) ? items : [items]) as LeaferNative[]
    const isMultiSelection = selectedItems.length > 1
    const patches = selectedItems.flatMap((object: LeaferNative) => {
      const layerId = object?.data?.layerId
      const layer = typeof layerId === 'string' ? document.layers[layerId] : undefined
      if (layer && typeof layerId === 'string' && !isMultiSelection) this.constrainObjectTransform(object, layerId, options)
      // `editSize: 'size'` 模式下，拖拽改的是 object.width/height 而不是 scale。
      // 早先只有 text 图层会把尺寸变化写回文档；image/shape 只在 transform 里落值，
      // 尺寸变化被丢弃，于是**松开鼠标后按旧尺寸回弹**（表现为"无法缩放"）。
      if (typeof layerId === 'string' && editor.config?.editSize !== 'scale'
        && (layer?.type === 'text' || layer?.type === 'image' || layer?.type === 'shape')) {
        const resized = this.createTextResizePatches(object, layerId, layer)
        if (resized) return resized
      }
      const patch = layer && this.createTransformPatch(object, layerId, layer, { snap: options.snap ?? !isMultiSelection })
      return patch ? [patch] : []
    })
    if (patches.length > 0) {
      this.emit('interactionCommitted', { patches })
      return true
    }
    return false
  }

  /**
   * `editSize: 'size'` 模式下，把 object 的宽高变化写回 `layers[id].size`。
   *
   * 名字沿用历史（最初只服务 Text），但现在同时服务 image/shape：
   * 这三种图层在 size 模式下都由 `object.width/height` 承载拖拽结果。
   */
  private createTextResizePatches(
    object: LeaferNative,
    layerId: string,
    layer: EditorDocument['layers'][string],
  ): DocumentPatch[] | undefined {
    if (this.editor?.config?.editSize === 'scale') return undefined
    const scaleX = Number(object.scaleX ?? 1)
    const scaleY = Number(object.scaleY ?? 1)
    const objectWidth = Number(object.width)
    const objectHeight = Number(object.height)
    const widthChanged = Number.isFinite(objectWidth) && Math.abs(objectWidth - layer.size.width) >= 0.5
    const heightChanged = Number.isFinite(objectHeight) && Math.abs(objectHeight - layer.size.height) >= 0.5
    const scaleChanged = Number.isFinite(scaleX) && Number.isFinite(scaleY)
      && (Math.abs(scaleX - layer.transform.scaleX) >= 0.0001 || Math.abs(scaleY - layer.transform.scaleY) >= 0.0001)
    if (!widthChanged && !heightChanged && !scaleChanged) return undefined

    // The resize plugin updates Text.width/height during the gesture. If a
    // scale-mode event reaches us (for compatibility with older plugin
    // versions), derive dimensions from the document's pre-gesture size. In
    // size mode, preserve a scale that was applied earlier in scale mode
    // (Shift+Z) instead of baking it into width/height and resetting the
    // transform to 1 - the mode is a persistent user choice now, so the
    // preserved scale is whatever the document already carries.
    const width = Math.max(1, Math.round(widthChanged ? objectWidth : layer.size.width))
    const height = Math.max(1, Math.round(heightChanged ? objectHeight : layer.size.height))
    const document = this.document
    if (!document) return undefined
    const parent = object.parent
    const isTopLevelObject = !parent || parent === this.requireTree()
    const worldPosition = !isTopLevelObject && object.getWorldPoint
      ? object.getWorldPoint({ x: 0, y: 0 })
      : { x: object.x, y: object.y }
    const position = isTopLevelObject
      ? worldPosition
      : { x: (worldPosition.x - this.viewport.pan.x) / this.viewport.zoom, y: (worldPosition.y - this.viewport.pan.y) / this.viewport.zoom }
    const constrained = constrainTransform({
      x: position.x,
      y: position.y,
      width,
      height,
      scaleX,
      scaleY,
      canvasWidth: document.canvas.width,
      canvasHeight: document.canvas.height,
      guides: document.guides,
    })
    return [
      { op: 'replace', path: ['layers', layerId, 'size'], value: { width, height } },
      {
        op: 'replace',
        path: ['layers', layerId, 'transform'],
        value: {
          ...layer.transform,
          x: constrained.x,
          y: constrained.y,
          scaleX: constrained.scaleX,
          scaleY: constrained.scaleY,
          flipX: Boolean(object.flipX) !== (scaleX < 0),
          flipY: Boolean(object.flipY) !== (scaleY < 0),
          rotation: finiteAngle(object.rotation, layer.transform.rotation),
          skewX: clampSkew(object.skewX ?? layer.transform.skewX),
          skewY: clampSkew(object.skewY ?? layer.transform.skewY),
        },
      },
    ]
  }

  private createTransformPatch(
    object: LeaferNative,
    layerId: string,
    layer: EditorDocument['layers'][string],
    options: { snap?: boolean } = {},
  ): DocumentPatch | undefined {
    const document = this.document
    if (!document) return undefined
    const parent = object.parent
    const isTopLevelObject = !parent || parent === this.requireTree()
    const worldPosition = !isTopLevelObject && object.getWorldPoint
      ? object.getWorldPoint({ x: 0, y: 0 })
      : { x: object.x, y: object.y }
    const documentPosition = isTopLevelObject
      ? { x: object.x, y: object.y }
      : {
          x: (worldPosition.x - this.viewport.pan.x) / this.viewport.zoom,
          y: (worldPosition.y - this.viewport.pan.y) / this.viewport.zoom,
        }
    const constrained = constrainTransform({
      x: documentPosition.x,
      y: documentPosition.y,
      width: layer.size.width,
      height: layer.size.height,
      scaleX: object.scaleX,
      scaleY: object.scaleY,
      canvasWidth: document.canvas.width,
      canvasHeight: document.canvas.height,
      guides: document.guides,
      snap: options.snap,
    })
    const rotation = finiteAngle(object.rotation, layer.transform.rotation)
    const skewX = clampSkew(object.skewX ?? layer.transform.skewX)
    const skewY = clampSkew(object.skewY ?? layer.transform.skewY)
    return {
      op: 'replace',
      path: ['layers', layerId, 'transform'],
      value: {
        ...layer.transform,
        x: constrained.x,
        y: constrained.y,
        scaleX: constrained.scaleX,
        scaleY: constrained.scaleY,
        rotation,
        skewX,
        skewY,
        flipX: object.flipX ?? layer.transform.flipX,
        flipY: object.flipY ?? layer.transform.flipY,
      },
    }
  }

  private constrainEditorTransforms(event?: LeaferNative, options: { snap?: boolean } = {}): void {
    const editor = this.editor
    const document = this.document
    if (!editor || !document) return
    const items = this.getEditorTransformTargets(event)
    const targets = (Array.isArray(items) ? items : [items]) as LeaferNative[]
    if (targets.length > 1) {
      this.constrainMultiSelection(targets, options)
      return
    }
    for (const object of targets) {
      const layerId = object?.data?.layerId
      if (typeof layerId === 'string') this.constrainObjectTransform(object, layerId, options)
    }
  }

  private constrainMultiSelection(targets: readonly LeaferNative[], options: { snap?: boolean } = {}): void {
    const document = this.document
    if (!document) return
    /*
     * 多选只按**整体**约束一次，不再逐个对象吸附。
     *
     * 逐个调用 constrainObjectTransform 会让每个元素各自吸附到最近的画布边缘/中线，
     * 元素之间的相对位置被打散：离中线越远，被拉动的距离越大——表现就是
     * "选中多个元素拖动时，元素像被吸向画布中心"。整体约束用同一个 delta 平移所有
     * 成员，间距保持不变。
     */
    const moving = unionAlignmentBounds(
      targets.map((object) => this.getAlignmentBounds(object)).filter(Boolean) as AlignmentBounds[],
    )
    if (!moving) return
    const constrained = constrainTransform({
      x: moving.x,
      y: moving.y,
      width: moving.width,
      height: moving.height,
      scaleX: 1,
      scaleY: 1,
      canvasWidth: document.canvas.width,
      canvasHeight: document.canvas.height,
      guides: document.guides,
      snap: options.snap,
    })
    const delta = { x: constrained.x - moving.x, y: constrained.y - moving.y }
    if (!delta.x && !delta.y) return
    for (const object of targets) this.moveObjectByDocumentDelta(object, delta.x, delta.y)
  }

  private moveObjectByDocumentDelta(object: LeaferNative, x: number, y: number): void {
    const parent = object.parent
    if (!parent || parent === this.requireTree()) {
      object.x = Number(object.x) + x
      object.y = Number(object.y) + y
      return
    }
    if (typeof object.moveWorld === 'function') object.moveWorld(x, y)
  }

  private getEditorTransformTargets(event?: LeaferNative): LeaferNative[] {
    const editor = this.editor
    if (!editor) return []
    const eventTarget = event?.target
    if (eventTarget?.data?.layerId) return [eventTarget]
    const editorItems = editor.list ?? editor.leafList?.list ?? []
    if (editorItems.length > 0) return Array.isArray(editorItems) ? editorItems : [editorItems]
    return this.selectedLayerIds
      .map((layerId) => this.objectsByLayerId.get(layerId))
      .filter((object): object is LeaferNative => Boolean(object))
  }

  private updateAlignmentGuides(targets: readonly LeaferNative[]): void {
    const selectedIds = new Set(targets.map((object) => object?.data?.layerId).filter(Boolean))
    const moving = unionAlignmentBounds(
      targets.map((object) => this.getAlignmentBounds(object)).filter(Boolean) as AlignmentBounds[],
    )
    if (!moving) {
      this.clearAlignmentGuides()
      return
    }

    const document = this.document
    const references: AlignmentBounds[] = []
    if (document) {
      references.push({ x: 0, y: 0, width: document.canvas.width, height: document.canvas.height })
    }
    for (const [layerId, object] of this.objectsByLayerId) {
      if (selectedIds.has(layerId) || !object.visible) continue
      const bounds = this.getAlignmentBounds(object)
      if (bounds) references.push(bounds)
    }
    const guides = calculateAlignmentGuides(moving, references)
    this.clearAlignmentGuides()
    const ui = requireUiClasses()
    for (const guide of guides) {
      const start = guide.start * this.viewport.zoom
        + (guide.axis === 'vertical' ? this.viewport.pan.y : this.viewport.pan.x)
      const position = guide.position * this.viewport.zoom
        + (guide.axis === 'vertical' ? this.viewport.pan.x : this.viewport.pan.y)
      const width = (guide.end - guide.start) * this.viewport.zoom
      const line = guide.axis === 'vertical'
        ? new ui.Line({
            x: position,
            y: start,
            width,
            rotation: 90,
          })
        : new ui.Line({
            x: start,
            y: position,
            width,
          })
      line.set({
        stroke: '#4D9FFF',
        strokeWidth: 1,
        opacity: 0.9,
        hittable: false,
        tag: 'alignment-guide',
      })
      line.__alignmentGuide = true
      this.requireSky().add(line)
      this.alignmentGuideObjects.push(line)
    }
    this.requireLeafer().forceRender()
  }

  private clearAlignmentGuides(): void {
    const sky = this.sky
    if (!sky) {
      this.alignmentGuideObjects = []
      return
    }
    for (const guide of this.alignmentGuideObjects) sky.remove(guide)
    this.alignmentGuideObjects = []
  }

  private getAlignmentBounds(object: LeaferNative): AlignmentBounds | undefined {
    const x = Number(object.x)
    const y = Number(object.y)
    const width = Math.abs(Number(object.width) * Number(object.scaleX ?? 1))
    const height = Math.abs(Number(object.height) * Number(object.scaleY ?? 1))
    if (![x, y, width, height].every(Number.isFinite)) return undefined
    return { x, y, width: Math.max(0, width), height: Math.max(0, height) }
  }

  private constrainObjectTransform(object: LeaferNative, layerId: string, options: { snap?: boolean } = {}): void {
    const document = this.document
    const layer = document?.layers[layerId]
    if (!document || !layer) return

    const parent = object.parent
    const isTopLevelObject = !parent || parent === this.requireTree()
    const worldPosition = !isTopLevelObject && object.getWorldPoint
      ? object.getWorldPoint({ x: 0, y: 0 })
      : { x: object.x, y: object.y }
    const documentPosition = isTopLevelObject
      ? { x: object.x, y: object.y }
      : {
          x: (worldPosition.x - this.viewport.pan.x) / this.viewport.zoom,
          y: (worldPosition.y - this.viewport.pan.y) / this.viewport.zoom,
        }
    const constrained = constrainTransform({
      x: documentPosition.x,
      y: documentPosition.y,
      width: layer.size.width,
      height: layer.size.height,
      scaleX: object.scaleX,
      scaleY: object.scaleY,
      canvasWidth: document.canvas.width,
      canvasHeight: document.canvas.height,
      guides: document.guides,
      snap: options.snap,
    })

    if (isTopLevelObject) {
      object.x = constrained.x
      object.y = constrained.y
    }
    object.scaleX = constrained.scaleX
    object.scaleY = constrained.scaleY
    object.rotation = finiteAngle(object.rotation, layer.transform.rotation)
    object.skewX = clampSkew(object.skewX ?? layer.transform.skewX)
    object.skewY = clampSkew(object.skewY ?? layer.transform.skewY)
  }

  /**
   * 把 Leafer 原生视口的变化回写给 React 覆盖层。
   *
   * 滚轮、空格/中键拖拽、双指捏合都由 `design` 视口在引擎内完成；这里只读
   * `zoomLayer` 的最终变换，不再自己算 pan/zoom（否则同一手势会被处理两次）。
   */
  private bindViewportEvents(): void {
    const sync = (): void => this.syncViewportFromNative()
    for (const target of [this.leafer, this.tree]) {
      target?.on?.('move', sync)
      target?.on?.('zoom', sync)
      target?.on?.('move.end', sync)
      target?.on?.('zoom.end', sync)
    }
  }

  private syncViewportFromNative(): void {
    const zoomLayer = this.leafer?.zoomLayer
    if (!zoomLayer) return
    const zoom = Math.abs(Number(zoomLayer.scaleX)) || 1
    const pan = { x: Number(zoomLayer.x) || 0, y: Number(zoomLayer.y) || 0 }
    const current = this.viewport
    if (
      Math.abs(current.zoom - zoom) < 1e-6
      && Math.abs(current.pan.x - pan.x) < 1e-6
      && Math.abs(current.pan.y - pan.y) < 1e-6
    ) return
    this.viewport = { zoom, pan }
    this.editor?.update?.()
    this.emit('viewportChanged', this.viewport)
  }

  /**
   * 用原生场景渲染当前文档到 RGBA（不导出编辑器覆盖层）。
   *
   * `transparent` 时临时清空页面 Frame 的 fill；画布尺寸固定为文档大小，
   * 通过 export 的 `clip` 把渲染包围盒裁到文档矩形。
   */
  async renderDocumentRgba(options: { transparent?: boolean; rect?: { x: number; y: number; width: number; height: number } } = {}): Promise<{ width: number; height: number; data: Uint8ClampedArray } | undefined> {
    const tree = this.tree
    const document = this.document
    if (!tree || !document) return undefined
    const frame = this.frame
    const previousFill = frame?.fill
    if (frame) {
      // 导出必须使用文档背景，而不是画布上的“换底预览”。
      frame.fill = options.transparent
        ? ''
        : (paintToLeaferFill(document.canvas.background, (id) => resolveDocumentAssetUrl(document.assets[id])) ?? '') as never
    }
    try {
      let output: { width: number; height: number; data: Uint8ClampedArray } | undefined
      const bounds = tree.getBounds?.('render', 'inner') ?? { x: 0, y: 0 }
      const rect = options.rect
      const width = Math.max(1, Math.round(rect?.width ?? document.canvas.width))
      const height = Math.max(1, Math.round(rect?.height ?? document.canvas.height))
      await tree.export?.('png', {
        pixelRatio: 1,
        clip: { x: -(bounds.x ?? 0) + (rect?.x ?? 0), y: -(bounds.y ?? 0) + (rect?.y ?? 0), width, height },
        onCanvas: (canvas: { context: { getImageData: (x: number, y: number, w: number, h: number) => { data: Uint8ClampedArray; width: number; height: number } }; pixelWidth: number; pixelHeight: number }) => {
          const image = canvas.context.getImageData(0, 0, canvas.pixelWidth, canvas.pixelHeight)
          output = { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) }
        },
      })
      return output
    } finally {
      if (frame) frame.fill = previousFill
    }
  }

  /** 原生“适应窗口”：按文档矩形（不是全部内容包围盒）缩放并居中。 */
  fitViewport(padding?: readonly number[]): boolean {
    const doc = this.document
    const leafer = this.leafer
    if (!doc || !leafer) return false
    const canvas = leafer.canvas
    if (!canvas || canvas.width <= 0 || canvas.height <= 0) return false
    const top = padding?.[0] ?? 0
    const right = padding?.[1] ?? 0
    const bottom = padding?.[2] ?? 0
    const left = padding?.[3] ?? 0
    const availableWidth = Math.max(1, canvas.width - left - right)
    const availableHeight = Math.max(1, canvas.height - top - bottom)
    const docWidth = Math.max(1, doc.canvas.width)
    const docHeight = Math.max(1, doc.canvas.height)
    const zoom = Math.min(
      VIEWPORT_MAX_ZOOM,
      Math.max(VIEWPORT_MIN_ZOOM, Math.min(availableWidth / docWidth, availableHeight / docHeight)),
    )
    /*
     * 不依赖 tree.getBounds：文档刚 set 进来、场景还没投影时 bounds 可能是 0，
     * leafer.zoom(bounds) 会把缩放夹到 1，之后 ResizeObserver 再按 1 居中，
     * 于是首屏永远不 fit（E2E 里表现为点击坐标落到标尺上）。
     */
    leafer.zoom(zoom)
    const layer = leafer.zoomLayer
    if (layer) {
      layer.x = left + (availableWidth - docWidth * zoom) / 2
      layer.y = top + (availableHeight - docHeight * zoom) / 2
    }
    this.syncViewportFromNative()
    return true
  }

  /** 原生缩放到指定比例（围绕画布中心）。 */
  setZoom(zoom: number): void {
    if (!this.leafer || !Number.isFinite(zoom) || zoom <= 0) return
    this.leafer.zoom(zoom)
    this.syncViewportFromNative()
  }

  private applyViewport(): void {
    const leafer = this.requireLeafer()
    const zoomLayer = leafer.zoomLayer
    if (zoomLayer && typeof leafer.zoom === 'function') {
      // 注意：viewport 插件的 `zoomLayer` 就是 **tree**（Leafer `zoomLayerType()`：
      // App → `tree.zoomLayer` → tree 自身），所以 zoom/pan 只变换 tree；
      // **sky/ground 仍停在画布坐标**。依赖这一点的地方：
      //   - `maskBrushPreviewPoint()`：天空层里的 Pen 用画布坐标；
      //   - `camera`/ruler 换算：`canvas = pan + document * zoom`。
      leafer.zoom(this.viewport.zoom)
      zoomLayer.x = this.viewport.pan.x
      zoomLayer.y = this.viewport.pan.y
    } else {
      // Keep a fallback for non-browser/test builds where the optional
      // viewport plugin is not initialized.
      for (const layer of [this.requireGround(), this.requireTree(), this.requireSky()]) {
        layer.x = this.viewport.pan.x
        layer.y = this.viewport.pan.y
        layer.scaleX = this.viewport.zoom
        layer.scaleY = this.viewport.zoom
      }
    }
    leafer.forceRender()
  }

  private requireLeafer(): LeaferNative {
    if (!this.leafer) throw new Error('Leafer canvas is not mounted')
    return this.leafer
  }

  private requireTree(): LeaferNative {
    if (!this.tree) throw new Error('Leafer tree is not mounted')
    return this.tree
  }

  private requireGround(): LeaferNative {
    if (!this.ground) throw new Error('Leafer ground is not mounted')
    return this.ground
  }

  private requireSky(): LeaferNative {
    if (!this.sky) throw new Error('Leafer sky is not mounted')
    return this.sky
  }

  private requireEditor(): LeaferNative {
    if (!this.editor) throw new Error('Leafer editor is not mounted')
    return this.editor
  }

  private emit<E extends keyof EngineEventMap>(event: E, payload: EngineEventMap[E]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(payload)
  }
}

let uiClasses: Record<string, any> | undefined
let editorClasses: Record<string, any> | undefined
/** 绘制工具 → 图层默认名。集中一处，避免创建与渲染两处各写一份三元表达式。 */
const SHAPE_TOOL_NAMES: Record<string, string> = {
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  triangle: 'Triangle',
  line: 'Line',
  polygon: 'Polygon',
}

/**
 * 正多边形顶点（扁平数组，Leafer Polygon 的点位格式）。
 *
 * 顶点朝上：起始角 -90°，这样六边形 / 三角形的视觉重心是正的，
 * 与「用户画了个形状」的直觉一致，而不是歪着的。
 */
function regularPolygonPoints(width: number, height: number, sides: number): number[] {
  const count = Math.max(3, Math.floor(sides))
  const radiusX = width / 2
  const radiusY = height / 2
  const points: number[] = []
  for (let index = 0; index < count; index += 1) {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count
    points.push(radiusX + Math.cos(angle) * radiusX, radiusY + Math.sin(angle) * radiusY)
  }
  return points
}

function requireUiClasses(): Record<string, any> {
  if (!uiClasses) throw new Error('Leafer UI classes are not initialized')
  return uiClasses
}

function requireEditorClasses(): Record<string, any> {
  if (!editorClasses) throw new Error('Leafer Editor classes are not initialized')
  return editorClasses
}



function intersects(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): boolean {
  return a.x <= b.x + b.width
    && a.x + a.width >= b.x
    && a.y <= b.y + b.height
    && a.y + a.height >= b.y
}

function normalizeBounds(bounds: { x: number; y: number; width: number; height: number }): { x: number; y: number; width: number; height: number } {
  const x = bounds.width < 0 ? bounds.x + bounds.width : bounds.x
  const y = bounds.height < 0 ? bounds.y + bounds.height : bounds.y
  return {
    x,
    y,
    width: Math.abs(bounds.width),
    height: Math.abs(bounds.height),
  }
}

function sameAffine(
  left: { a: number; b: number; c: number; d: number; e: number; f: number },
  right: { a: number; b: number; c: number; d: number; e: number; f: number },
): boolean {
  return Math.abs(left.a - right.a) < 1e-6
    && Math.abs(left.b - right.b) < 1e-6
    && Math.abs(left.c - right.c) < 1e-6
    && Math.abs(left.d - right.d) < 1e-6
    && Math.abs(left.e - right.e) < 1e-6
    && Math.abs(left.f - right.f) < 1e-6
}

function loadBrowserImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new globalThis.Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error(`Unable to load image asset: ${url.slice(0, 80)}`))
    image.src = url
  })
}

function scheduleRender(callback: () => void): number {
  if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(callback)
  return globalThis.setTimeout(callback, 16) as unknown as number
}

function cancelScheduledRender(frame: number): void {
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
  else globalThis.clearTimeout(frame)
}


// CLIP-RENDER-01：Leafer 桥内的最小仿射矩阵工具（与 mask-projection 同口径）。
interface ClipMatrix { a: number; b: number; c: number; d: number; e: number; f: number }

function multiplyMatrix(m1: ClipMatrix, m2: ClipMatrix): ClipMatrix {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
    e: m1.a * m2.e + m1.c * m2.f + m1.e,
    f: m1.b * m2.e + m1.d * m2.f + m1.f,
  }
}

function invertMatrix(matrix: ClipMatrix): ClipMatrix {
  const determinant = matrix.a * matrix.d - matrix.b * matrix.c
  const safe = Math.abs(determinant) < 1e-12 ? 1e-12 : determinant
  return {
    a: matrix.d / safe,
    b: -matrix.b / safe,
    c: -matrix.c / safe,
    d: matrix.a / safe,
    e: (matrix.c * matrix.f - matrix.d * matrix.e) / safe,
    f: (matrix.b * matrix.e - matrix.a * matrix.f) / safe,
  }
}