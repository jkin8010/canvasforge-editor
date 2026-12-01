import type { EditorDocument, Unregister } from '../core/index.js'
import type {
  DocumentPatch,
  BackgroundPreviewMode,
  CanvasSize,
  EngineCapabilityId,
  EngineEventMap,
  ExportOptions,
  HitTestResult,
  Point,
  ResizeMode,
  ViewportState,
} from './types.js'
import type { MaskBrushStyle } from './renderer-adapter.js'
import type { DrawingStyle, LeaferDrawingTool } from './renderer-adapter.js'

export interface EditorEngine {
  readonly id: string
  readonly contractVersion: string
  readonly capabilities: ReadonlySet<EngineCapabilityId>

  mount(container: HTMLElement): Promise<void>
  unmount(): Promise<void>
  setDocument(document: EditorDocument): Promise<void>
  applyPatches(patches: readonly DocumentPatch[]): Promise<void>
  setViewport(viewport: ViewportState): void
  getViewport?(): ViewportState
  /** 原生适应窗口（按文档矩形，padding = [top, right, bottom, left]）。 */
  fitViewport?(padding?: readonly number[]): boolean | void
  /** 原生缩放到指定比例（围绕画布中心）。 */
  setZoom?(zoom: number): void
  /** 原生场景渲染为 RGBA（文档尺寸，不含编辑器覆盖层）。 */
  renderDocumentRgba?(options?: { transparent?: boolean; rect?: { x: number; y: number; width: number; height: number } }): Promise<{ width: number; height: number; data: Uint8ClampedArray } | undefined>
  /** 把某一帧的 canvas 绑定到图像图层的 paint（APNG 导出用）。 */
  bindLayerFrameCanvas?(layerId: string, canvas: HTMLCanvasElement | null): void
  refreshLayerFrame?(layerId: string): void
  getLayerFrameCanvas?(layerId: string): HTMLCanvasElement | undefined
  restoreLayerFrame?(layerId: string): void
  getLayerDocumentBounds?(layerId: string): { x: number; y: number; width: number; height: number } | undefined
  setInteractionMode?(mode: 'select' | 'mask-brush' | 'pan'): void
  setResizeMode?(mode: ResizeMode): void
  /** CUT-07-BACKDROP-01：仅视图的背景检查（document/transparent/black/white）。 */
  setBackgroundPreview?(mode: BackgroundPreviewMode, options?: import('./types.js').BackgroundPreviewOptions): void
  setDrawingTool?(tool: LeaferDrawingTool): void
  /** 当前工具独占指针：期间画布上的图层不响应拖动（选区/裁切等工具用）。 */
  setToolOwnsPointer?(owns: boolean): void
  setDrawingStyle?(style: DrawingStyle): void
  setMaskBrushStyle?(style: MaskBrushStyle): void
  clearMaskBrushPreview?(): void
  /**
   * 播放期间临时隐藏某图层（不改文档、不进历史）。
   *
   * 画布上的 APNG 播放层盖在图层之上；底层若继续画静态帧，帧的透明区就会
   * 透出那张静止图，观感是"动画上还压着一帧"。播放结束或取消选择时恢复。
   */
  setLayerPlaybackHidden?(layerId: string, hidden: boolean): void
  setLayerPreviewHidden?(layerId: string, hidden: boolean): void
  setLayerPreviewSource?(layerId: string, source: string | null): void
  setLayerMaskPreviewSource?(layerId: string, source: string | null): void
  resize?(size: CanvasSize): void
  hitTest(point: Point): readonly HitTestResult[]
  hitTestText?(point: Point): readonly HitTestResult[]
  setSelection(ids: readonly string[]): void
  getSelection?(): readonly string[]
  openTextEditor?(layerId: string): void
  addTextAt?(point: Point): void
  cancelTextDrawing?(): void
  consumeNextTextTap?(): void
  export(options: ExportOptions): Promise<Blob>
  subscribe<E extends keyof EngineEventMap>(
    event: E,
    listener: (payload: EngineEventMap[E]) => void,
  ): Unregister
  getCapability<T = unknown>(id: EngineCapabilityId): T | undefined
}
