import type { EditorDocument, Unregister } from '../../src/core/index.js'
import type {
  DocumentPatch,
  EditorEngine,
  EngineCapabilityId,
  EngineEventMap,
  ExportOptions,
  HitTestResult,
  Point,
  ViewportState,
} from '../../src/engine/index.js'
import { EDITOR_CONTRACT_VERSION } from '../../src/version.js'

interface TestEngineOptions {
  id?: string
  capabilities?: ReadonlyMap<EngineCapabilityId, unknown>
  hitTestResults?: readonly HitTestResult[]
}

export class TestEngine implements EditorEngine {
  readonly id: string
  readonly contractVersion = EDITOR_CONTRACT_VERSION
  readonly capabilities: ReadonlySet<EngineCapabilityId>

  private readonly capabilityValues: ReadonlyMap<EngineCapabilityId, unknown>
  private readonly listeners = new Map<keyof EngineEventMap, Set<(value: unknown) => void>>()
  private readonly configuredHitTestResults: readonly HitTestResult[]
  private document?: EditorDocument
  private patches: DocumentPatch[] = []
  private viewport: ViewportState = { zoom: 1, pan: { x: 0, y: 0 } }
  private selection: readonly string[] = []
  private mounted = false

  constructor(options: TestEngineOptions = {}) {
    this.id = options.id ?? 'test'
    this.capabilityValues = options.capabilities ?? new Map()
    this.capabilities = new Set(this.capabilityValues.keys())
    this.configuredHitTestResults = options.hitTestResults ?? []
  }

  async mount(_container: HTMLElement): Promise<void> {
    this.mounted = true
  }

  async unmount(): Promise<void> {
    this.mounted = false
    this.listeners.clear()
  }

  async setDocument(document: EditorDocument): Promise<void> {
    this.document = document
  }

  async applyPatches(patches: readonly DocumentPatch[]): Promise<void> {
    this.patches.push(...patches)
  }

  setViewport(viewport: ViewportState): void {
    this.viewport = viewport
    this.emit('viewportChanged', viewport)
  }

  hitTest(_point: Point): readonly HitTestResult[] {
    return this.configuredHitTestResults
  }

  setSelection(ids: readonly string[]): void {
    this.selection = [...ids]
    this.emit('selectionChanged', { layerIds: this.selection })
  }

  async export(options: ExportOptions): Promise<Blob> {
    return new Blob([], { type: options.format })
  }

  subscribe<E extends keyof EngineEventMap>(
    event: E,
    listener: (payload: EngineEventMap[E]) => void,
  ): Unregister {
    const listeners = this.listeners.get(event) ?? new Set()
    listeners.add(listener as (value: unknown) => void)
    this.listeners.set(event, listeners)
    return () => listeners.delete(listener as (value: unknown) => void)
  }

  getCapability<T = unknown>(id: EngineCapabilityId): T | undefined {
    return this.capabilityValues.get(id) as T | undefined
  }

  isMounted(): boolean {
    return this.mounted
  }

  getDocument(): EditorDocument | undefined {
    return this.document
  }

  getAppliedPatches(): readonly DocumentPatch[] {
    return this.patches
  }

  getViewport(): ViewportState {
    return this.viewport
  }

  getSelection(): readonly string[] {
    return this.selection
  }

  private emit<E extends keyof EngineEventMap>(
    event: E,
    payload: EngineEventMap[E],
  ): void {
    for (const listener of this.listeners.get(event) ?? []) listener(payload)
  }
}

export function createTestEngine(options: TestEngineOptions = {}): TestEngine {
  return new TestEngine(options)
}

export function createTestEngineFactory(options: TestEngineOptions = {}): {
  create(): TestEngine
} {
  return { create: () => createTestEngine(options) }
}
