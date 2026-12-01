import { createPhotoCraftEngine } from '../src/engine/photocraft/index.js'
import { createLeaferEngine } from '../src/engine/leafer/index.js'
import type { PhotoCraftEngineOptions, PhotoCraftRuntime } from '../src/engine/photocraft/index.js'
import type { EngineFactory, ExportOptions, ViewportState } from '../src/engine/index.js'
import type { PhotoCraftDocumentProjection } from '../src/engine/photocraft/index.js'
import { createPhotoCraftWasmRuntime } from './photocraft-wasm-runtime.js'
import type { PlaygroundEngineSelection } from './fixture-documents.js'

// 引擎装配层。fixture 文档本身在 `fixture-documents.ts`（只依赖 src/core），
// 这样保真守卫测试可以在不引入浏览器专属模块的前提下直接校验它。
export * from './fixture-documents.js'

export function createLeaferPreviewFactory(): EngineFactory {
  return createLeaferEngine()
}

export function createPhotoCraftPreviewFactory(
  runtimeState: PlaygroundEngineSelection['runtimeState'],
): EngineFactory {
  const options: PhotoCraftEngineOptions = {
    createRuntime: () => runtimeState === 'wasm'
      ? createPhotoCraftWasmRuntime()
      : new PlaygroundPhotoCraftRuntime(runtimeState),
  }
  return createPhotoCraftEngine(options)
}

// Legacy validation-only PhotoCraft adapter. It is intentionally not wired to the
// active playground engine selection; production experiments use Leafer + Rust/WASM.
class PlaygroundPhotoCraftRuntime implements PhotoCraftRuntime {
  readonly version = 'boundary-preview'
  private document: PhotoCraftDocumentProjection | undefined
  private viewport: ViewportState = { zoom: 1, pan: { x: 0, y: 0 } }

  constructor(private readonly runtimeState: PlaygroundEngineSelection['runtimeState']) {}

  async initialize(): Promise<void> {
    if (this.runtimeState === 'unavailable') {
      throw new Error('PhotoCraft WASM Facade is unavailable in this validation build')
    }
  }

  async setDocument(document: PhotoCraftDocumentProjection): Promise<void> {
    this.document = document
  }

  setViewport(viewport: ViewportState): void {
    this.viewport = viewport
  }

  async export(options: ExportOptions): Promise<Blob> {
    if (!this.document) throw new Error('PhotoCraft preview has no document')
    return new Blob([], { type: options.format })
  }

  async dispose(): Promise<void> {
    this.document = undefined
    this.viewport = { zoom: 1, pan: { x: 0, y: 0 } }
  }
}
