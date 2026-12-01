import type { EditorDocument, Unregister } from '../../../src/core/index.js'
import type {
  CanvasSize,
  DocumentPatch,
  EngineEventMap,
  ExportOptions,
  HitTestResult,
  Point,
  ViewportState,
} from '../../../src/engine/index.js'
import type { LeaferCanvasBridge } from '../../../src/engine/leafer/leafer-canvas-bridge.js'

/**
 * Leafer 引擎契约测试用的假 Canvas Bridge。
 *
 * 历史上它继承自 Fabric 的 fake bridge；Fabric 适配器移除后（2026-10-30），
 * 这里内联了它实际用到的那部分通用行为，不再依赖任何已删除的模块。
 */
export class FakeLeaferCanvasBridge implements LeaferCanvasBridge {
  readonly incrementalPatches: DocumentPatch[][] = []
  readonly maskPreviewSources = new Map<string, string | null>()

  mountCalls = 0
  unmountCalls = 0
  readonly documents: EditorDocument[] = []
  viewport: ViewportState = { zoom: 1, pan: { x: 0, y: 0 } }
  size: CanvasSize = { width: 0, height: 0 }
  selection: readonly string[] = []
  hitTestResults: readonly HitTestResult[] = []
  resizeMode: 'size' | 'scale' = 'size'

  private readonly listeners = new Map<
    keyof EngineEventMap,
    Set<(payload: unknown) => void>
  >()

  setLayerMaskPreviewSource(layerId: string, source: string | null): void {
    this.maskPreviewSources.set(layerId, source)
  }

  setResizeMode(mode: 'size' | 'scale'): void {
    if (mode === this.resizeMode) return
    this.resizeMode = mode
    this.emit('resizeModeChanged', { mode })
  }

  async applyPatches(document: EditorDocument, patches: readonly DocumentPatch[]): Promise<boolean> {
    this.incrementalPatches.push([...patches])
    this.documents.push(document)
    return true
  }

  async mount(_container: HTMLElement): Promise<void> {
    this.mountCalls += 1
  }

  async unmount(): Promise<void> {
    this.unmountCalls += 1
    this.listeners.clear()
  }

  async replaceDocument(document: EditorDocument): Promise<void> {
    this.documents.push(document)
  }

  setViewport(viewport: ViewportState): void {
    this.viewport = viewport
    this.emit('viewportChanged', viewport)
  }

  resize(size: CanvasSize): void {
    this.size = size
  }

  hitTest(_point: Point): readonly HitTestResult[] {
    return this.hitTestResults
  }

  setSelection(ids: readonly string[]): void {
    this.selection = [...ids]
    this.emit('selectionChanged', { layerIds: this.selection })
  }

  async export(options: ExportOptions): Promise<Blob> {
    return new Blob([], { type: options.format })
  }

  notifyError(error: unknown): void {
    this.emit('error', { error })
  }

  subscribe<E extends keyof EngineEventMap>(
    event: E,
    listener: (payload: EngineEventMap[E]) => void,
  ): Unregister {
    const listeners = this.listeners.get(event) ?? new Set()
    listeners.add(listener as (payload: unknown) => void)
    this.listeners.set(event, listeners)
    return () => listeners.delete(listener as (payload: unknown) => void)
  }

  emit<E extends keyof EngineEventMap>(
    event: E,
    payload: EngineEventMap[E],
  ): void {
    for (const listener of this.listeners.get(event) ?? []) listener(payload)
  }
}