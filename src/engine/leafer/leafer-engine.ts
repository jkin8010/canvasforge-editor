import type { EditorDocument, Unregister } from '../../core/index.js'
import { applyDocumentPatches } from '../../core/document/apply-document-patches.js'
import type {
  DocumentPatch,
  EngineCapabilityId,
  EngineEventMap,
  ExportOptions,
  HitTestResult,
  Point,
  ResizeMode,
  ViewportState,
  CanvasSize,
} from '../types.js'
import type { EditorEngine } from '../contract.js'
import { EDITOR_CONTRACT_VERSION } from '../../version.js'
import type { LeaferCanvasBridge } from './leafer-canvas-bridge.js'
import type { DrawingStyle, LeaferDrawingTool } from '../renderer-adapter.js'

export interface LeaferEngineDependencies {
  createBridge(): LeaferCanvasBridge
}

export class LeaferEngine implements EditorEngine {
  readonly id = 'leafer'
  readonly contractVersion = EDITOR_CONTRACT_VERSION
  readonly capabilities: ReadonlySet<EngineCapabilityId> = new Set([
    'renderer.native-selection',
    'leafer.scene-tree',
    'leafer.hit-test',
    'leafer.raster-export',
  ])
  private readonly bridge: LeaferCanvasBridge
  private document: EditorDocument | undefined
  private mounted = false
  private cleanupComplete = false

  constructor(dependencies: LeaferEngineDependencies) {
    this.bridge = dependencies.createBridge()
  }

  async mount(container: HTMLElement): Promise<void> {
    if (this.mounted) return
    await this.bridge.mount(container)
    this.mounted = true
    this.cleanupComplete = false
    if (this.document) await this.bridge.replaceDocument(this.document)
  }

  async unmount(): Promise<void> {
    if (this.cleanupComplete) return
    this.mounted = false
    this.cleanupComplete = true
    await this.bridge.unmount()
  }

  async setDocument(document: EditorDocument): Promise<void> {
    this.document = document
    if (this.mounted) await this.bridge.replaceDocument(document)
  }

  async applyPatches(patches: readonly DocumentPatch[]): Promise<void> {
    if (!this.document) throw new Error('Cannot apply patches without a document')
    try {
      const next = applyDocumentPatches(this.document, patches)
      if (this.mounted) {
        const appliedIncrementally = this.bridge.applyPatches
          ? await this.bridge.applyPatches(next, patches)
          : false
        if (!appliedIncrementally) await this.bridge.replaceDocument(next)
      }
      this.document = next
    } catch (error) {
      this.bridge.notifyError(error)
      throw error
    }
  }

  setViewport(viewport: ViewportState): void { this.bridge.setViewport(viewport) }
  getViewport(): ViewportState { return this.bridge.getViewport?.() ?? { zoom: 1, pan: { x: 0, y: 0 } } }
  fitViewport(padding?: readonly number[]): boolean { return this.bridge.fitViewport?.(padding) === true }
  setZoom(zoom: number): void { this.bridge.setZoom?.(zoom) }
  renderDocumentRgba(options?: { transparent?: boolean; rect?: { x: number; y: number; width: number; height: number } }): Promise<{ width: number; height: number; data: Uint8ClampedArray } | undefined> { return this.bridge.renderDocumentRgba?.(options) ?? Promise.resolve(undefined) }
  /** CUT-07-BACKDROP-01：仅视图背景检查（委托给 Leafer 桥）。 */
  setBackgroundPreview(mode: Parameters<NonNullable<EditorEngine['setBackgroundPreview']>>[0]): void {
    this.bridge.setBackgroundPreview?.(mode)
  }
  setInteractionMode(mode: 'select' | 'mask-brush' | 'pan'): void { this.bridge.setInteractionMode?.(mode) }
  setResizeMode(mode: ResizeMode): void { this.bridge.setResizeMode?.(mode) }
  setToolOwnsPointer(owns: boolean): void { this.bridge.setToolOwnsPointer?.(owns) }

  setDrawingTool(tool: LeaferDrawingTool): void { this.bridge.setDrawingTool?.(tool) }
  setDrawingStyle(style: DrawingStyle): void { this.bridge.setDrawingStyle?.(style) }
  setMaskBrushStyle(style: Parameters<NonNullable<LeaferCanvasBridge['setMaskBrushStyle']>>[0]): void {
    this.bridge.setMaskBrushStyle?.(style)
  }
  clearMaskBrushPreview(): void { this.bridge.clearMaskBrushPreview?.() }
  setLayerPreviewSource(layerId: string, source: string | null): void { this.bridge.setLayerPreviewSource?.(layerId, source) }

  bindLayerFrameCanvas(layerId: string, canvas: HTMLCanvasElement | null): void { this.bridge.bindLayerFrameCanvas?.(layerId, canvas) }

  refreshLayerFrame(layerId: string): void { this.bridge.refreshLayerFrame?.(layerId) }
  getLayerFrameCanvas(layerId: string): HTMLCanvasElement | undefined { return this.bridge.getLayerFrameCanvas?.(layerId) }
  restoreLayerFrame(layerId: string): void { this.bridge.restoreLayerFrame?.(layerId) }
  getLayerDocumentBounds(layerId: string): { x: number; y: number; width: number; height: number } | undefined { return this.bridge.getLayerDocumentBounds?.(layerId) }
  setLayerMaskPreviewSource(layerId: string, source: string | null): void { this.bridge.setLayerMaskPreviewSource?.(layerId, source) }
  resize(size: CanvasSize): void { this.bridge.resize(size) }
  hitTest(point: Point): readonly HitTestResult[] { return this.bridge.hitTest(point) }
  hitTestText(point: Point): readonly HitTestResult[] { return this.bridge.hitTestText?.(point) ?? [] }
  setSelection(ids: readonly string[]): void { this.bridge.setSelection(ids) }
  getSelection(): readonly string[] { return this.bridge.getSelection?.() ?? [] }
  openTextEditor(layerId: string): void { this.bridge.openTextEditor?.(layerId) }
  addTextAt(point: Point): void { this.bridge.addTextAt?.(point) }
  cancelTextDrawing(): void { this.bridge.cancelTextDrawing?.() }
  consumeNextTextTap(): void { this.bridge.consumeNextTextTap?.() }
  export(options: ExportOptions): Promise<Blob> { return this.bridge.export(options) }
  subscribe<E extends keyof EngineEventMap>(event: E, listener: (payload: EngineEventMap[E]) => void): Unregister {
    return this.bridge.subscribe(event, listener)
  }
  getCapability<T = unknown>(id: EngineCapabilityId): T | undefined {
    if (this.capabilities.has(id)) return { id, engine: 'leafer' } as T
    return undefined
  }
}
