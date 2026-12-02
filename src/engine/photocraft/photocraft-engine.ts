import type { EditorDocument, Unregister } from '../../core/index.js'
import { applyDocumentPatches } from '../../core/document/apply-document-patches.js'
import type {
  DocumentPatch,
  EngineCapabilityId,
  EngineEventMap,
  ExportOptions,
  HitTestResult,
  Point,
  ViewportState,
} from '../types.js'
import type { EditorEngine } from '../contract.js'
import { EDITOR_CONTRACT_VERSION } from '../../version.js'
import {
  PHOTOCRAFT_CAPABILITIES,
  type PhotoCraftEngineOptions,
  type PhotoCraftExportPayload,
  type PhotoCraftRuntime,
} from './photocraft-types.js'
import { projectPhotoCraftDocument } from './photocraft-document.js'

export class PhotoCraftEngineError extends Error {
  readonly code: 'RUNTIME_UNAVAILABLE' | 'RUNTIME_ERROR' | 'UNSUPPORTED'

  constructor(
    code: PhotoCraftEngineError['code'],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'PhotoCraftEngineError'
    this.code = code
  }
}

export class PhotoCraftEngine implements EditorEngine {
  readonly id = 'photocraft'
  readonly contractVersion = EDITOR_CONTRACT_VERSION
  readonly capabilities: ReadonlySet<EngineCapabilityId> = new Set([
    PHOTOCRAFT_CAPABILITIES.documentProjection,
    PHOTOCRAFT_CAPABILITIES.export,
  ])

  private document: EditorDocument | undefined
  private viewport: ViewportState = { zoom: 1, pan: { x: 0, y: 0 } }
  private selection: string[] = []
  private runtime: PhotoCraftRuntime | undefined
  private initialized = false
  private mounted = false
  private disposed = false
  private readonly listeners = new Map<
    keyof EngineEventMap,
    Set<(payload: unknown) => void>
  >()

  constructor(private readonly options: PhotoCraftEngineOptions) {}

  async mount(_container: HTMLElement): Promise<void> {
    if (this.mounted) return
    this.disposed = false
    try {
      const runtime = await this.ensureRuntime()
      await runtime.initialize()
      await runtime.mount?.(_container)
      this.initialized = true
      this.mounted = true
      if (this.document) await runtime.setDocument(projectPhotoCraftDocument(this.document))
      await this.applyRuntimeViewport()
    } catch (error) {
      this.emitError(error)
      throw error
    }
  }

  async unmount(): Promise<void> {
    if (this.disposed) return
    this.mounted = false
    this.disposed = true
    this.initialized = false
    const runtime = this.runtime
    this.runtime = undefined
    if (runtime) {
      await runtime.unmount?.()
      await runtime.dispose()
    }
    this.listeners.clear()
  }

  async setDocument(document: EditorDocument): Promise<void> {
    this.document = document
    if (!this.mounted) return
    try {
      await (await this.ensureRuntime()).setDocument(projectPhotoCraftDocument(document))
    } catch (error) {
      this.emitError(error)
      throw error
    }
  }

  async applyPatches(patches: readonly DocumentPatch[]): Promise<void> {
    if (!this.document) {
      const error = new PhotoCraftEngineError(
        'UNSUPPORTED',
        'Cannot apply patches without a document',
      )
      this.emitError(error)
      throw error
    }

    try {
      const next = applyDocumentPatches(this.document, patches)
      this.document = next
      if (this.mounted) {
        const runtime = await this.ensureRuntime()
        if (runtime.applyPatches) await runtime.applyPatches(patches, projectPhotoCraftDocument(next))
        else await runtime.setDocument(projectPhotoCraftDocument(next))
      }
    } catch (error) {
      this.emitError(error)
      throw error
    }
  }

  setViewport(viewport: ViewportState): void {
    this.viewport = { zoom: viewport.zoom, pan: { ...viewport.pan } }
    void this.applyRuntimeViewport().catch((error: unknown) => this.emitError(error))
    this.emit('viewportChanged', this.viewport)
  }

  hitTest(_point: Point): readonly HitTestResult[] {
    // Hit testing is deliberately not guessed from PhotoCraft's internal
    // rendering state until the engine can provide stable layer identities.
    return []
  }

  setSelection(ids: readonly string[]): void {
    this.selection = [...ids]
    this.emit('selectionChanged', { layerIds: this.selection })
  }

  async export(options: ExportOptions): Promise<Blob> {
    try {
      const payload = await (await this.ensureInitialized()).export(options)
      return await toBlob(payload, options.format)
    } catch (error) {
      this.emitError(error)
      throw error
    }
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

  getCapability<T = unknown>(id: EngineCapabilityId): T | undefined {
    if (id === PHOTOCRAFT_CAPABILITIES.documentProjection) {
      return { runtime: 'photocraft', version: this.runtime?.version ?? 'unknown' } as T
    }
    if (id === PHOTOCRAFT_CAPABILITIES.export) {
      return { formats: ['image/png', 'image/jpeg', 'image/webp'] } as T
    }
    return undefined
  }

  private async ensureRuntime(): Promise<PhotoCraftRuntime> {
    if (this.runtime) return this.runtime
    if (this.disposed) {
      throw new PhotoCraftEngineError('RUNTIME_UNAVAILABLE', 'PhotoCraft engine is disposed')
    }
    try {
      this.runtime = await this.options.createRuntime()
      return this.runtime
    } catch (error) {
      throw new PhotoCraftEngineError(
        'RUNTIME_UNAVAILABLE',
        'PhotoCraft runtime is unavailable',
        { cause: error },
      )
    }
  }

  private async ensureInitialized(): Promise<PhotoCraftRuntime> {
    const runtime = await this.ensureRuntime()
    if (!this.initialized) {
      await runtime.initialize()
      this.initialized = true
    }
    return runtime
  }

  private async applyRuntimeViewport(): Promise<void> {
    if (!this.mounted || !this.runtime?.setViewport) return
    await this.runtime.setViewport(this.viewport)
  }

  private emitError(error: unknown): void {
    this.emit('error', { error })
  }

  private emit<E extends keyof EngineEventMap>(event: E, payload: EngineEventMap[E]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(payload)
  }
}

async function toBlob(payload: PhotoCraftExportPayload, type: ExportOptions['format']): Promise<Blob> {
  if (payload instanceof Blob) return payload.type === type ? payload : payload.slice(0, payload.size, type)
  return new Blob([payload as BlobPart], { type })
}
