import type { EditorDocument, Unregister } from '../core/index.js'
import type {
  BackgroundPreviewMode,
  CanvasSize,
  DocumentPatch,
  EngineEventMap,
  ExportOptions,
  HitTestResult,
  Point,
  ResizeMode,
  ViewportState,
} from './types.js'

export interface MaskBrushStyle {
  radius: number
  hardness: number
  opacity: number
  target: 'normal' | 'mask'
  mode: 'paint' | 'erase' | 'restore' | 'refine'
}

export type LeaferDrawingTool = 'rectangle' | 'ellipse' | 'triangle' | 'line' | 'polygon' | 'text' | null

export interface DrawingStyle {
  fill: string
  stroke: string
  strokeWidth: number
  fontSize: number
}

/** Engine-neutral boundary for browser renderer adapters. */
export interface EditorRendererAdapter {
  mount(container: HTMLElement): Promise<void>
  unmount(): Promise<void>
  replaceDocument(document: EditorDocument): Promise<void>
  applyPatches?(document: EditorDocument, patches: readonly DocumentPatch[]): Promise<boolean>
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
  setDrawingTool?(tool: LeaferDrawingTool): void
  /**
   * 当前工具是否完全接管画布指针。
   *
   * 选区、裁切、取色这类工具自己要用拖拽，不能再让图层被拖动——否则一次拖拽
   * 会同时"画框"和"搬图"。指针/移动工具传 false。
   */
  setToolOwnsPointer?(owns: boolean): void
  setDrawingStyle?(style: DrawingStyle): void
  setMaskBrushStyle?(style: MaskBrushStyle): void
  /** CUT-07-BACKDROP-01: view-only background preview (Leafer supports it). */
  setBackgroundPreview?(mode: BackgroundPreviewMode): void
  clearMaskBrushPreview?(): void
  /**
   * APNG 播放：把图层的绘制源指向一个离屏 canvas。
   *
   * Leafer 的 image paint 最终是 `drawImage(image.view)`，所以把 `view` 换成我们的
   * canvas 之后，只要每帧往 canvas 上画一帧并通知重绘，动画就跟着走 —— 不需要替换
   * 场景对象，也不会有第二份渲染。
   */
  bindLayerFrameCanvas?(layerId: string, canvas: HTMLCanvasElement | null): void
  /** 通知某图层重绘（canvas 内容变了）。 */
  refreshLayerFrame?(layerId: string): void
  setLayerPreviewSource?(layerId: string, source: string | null): void
  /** Temporarily replaces a layer's mask source without changing the document. */
  setLayerMaskPreviewSource?(layerId: string, source: string | null): void
  resize(size: CanvasSize): void
  hitTest(point: Point): readonly HitTestResult[]
  hitTestText?(point: Point): readonly HitTestResult[]
  setSelection(ids: readonly string[]): void
  getSelection?(): readonly string[]
  /** Opens Leafer's native inner editor for a text layer, when supported. */
  openTextEditor?(layerId: string): void
  addTextAt?(point: Point): void
  cancelTextDrawing?(): void
  consumeNextTextTap?(): void
  export(options: ExportOptions): Promise<Blob>
  notifyError(error: unknown): void
  subscribe<E extends keyof EngineEventMap>(
    event: E,
    listener: (payload: EngineEventMap[E]) => void,
  ): Unregister
}
