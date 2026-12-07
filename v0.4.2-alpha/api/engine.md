<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/api/engine/ · 版本 v0.4.2-alpha · 源文件 由 src 的公开导出类型生成 -->

# 渲染引擎契约

> EditorEngine 接口、引擎工厂与 PhotoCraft 引擎实现。

- 导入路径：`@jkin8010/canvasforge-editor/engine`
- 源码入口：`src/engine/index.ts`
- 导出符号：31 个，来自 13 个模块

本页由 `pnpm docs:api` 从类型声明实时抽取，不作手工编辑。

## 函数（4）

### `createEngineFactory`

```ts
function createEngineFactory(create: () => EditorEngine): EngineFactory
```

来源：`src/engine/engine-factory.ts:7`

### `createLeaferEngine`

```ts
function createLeaferEngine(): EngineFactory
```

来源：`src/engine/leafer/create-leafer-engine.ts:6`

### `createPhotoCraftEngine`

```ts
function createPhotoCraftEngine(options: PhotoCraftEngineOptions): EngineFactory
```

来源：`src/engine/photocraft/create-photocraft-engine.ts:6`

### `projectPhotoCraftDocument`

```ts
function projectPhotoCraftDocument(document: EditorDocument): PhotoCraftDocumentProjection
```

Creates a detached JSON projection for the runtime boundary.

The projection intentionally keeps canvasforge's stable layer ids, ordering,
transforms and mask references. It does not carry class instances,
Fabric objects, Rust handles, or a reference to the canonical document.

来源：`src/engine/photocraft/photocraft-document.ts:11`

## 类（4）

### `LeaferEngine`

```ts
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

```

来源：`src/engine/leafer/leafer-engine.ts:23`

### `PhotoCraftCommandAdapter`

```ts
export class PhotoCraftCommandAdapter {
  constructor(private readonly executor: PhotoCraftCommandExecutor) {}

  async execute(command: EditorCommand): Promise<void> {
    await this.executor.execute(mapEditorCommandToPhotoCraft(command))
  }
}
```

Keeps PhotoCraft command ids and parameter names private to the adapter.
The executor is deliberately the only dependency that sees the descriptor.

来源：`src/engine/photocraft/photocraft-command-adapter.ts:15`

### `PhotoCraftEngine`

```ts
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

```

来源：`src/engine/photocraft/photocraft-engine.ts:36`

### `PhotoCraftEngineError`

```ts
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
```

来源：`src/engine/photocraft/photocraft-engine.ts:22`

## 常量与实例（2）

### `DEFAULT_RESIZE_MODE`

```ts
const DEFAULT_RESIZE_MODE: ResizeMode
```

来源：`src/engine/types.ts:54`

### `PHOTOCRAFT_CAPABILITIES`

```ts
const PHOTOCRAFT_CAPABILITIES: Readonly<{ readonly documentProjection: "photocraft.document-projection"; readonly export: "photocraft.export"; }>
```

来源：`src/engine/photocraft/photocraft-types.ts:47`

## 类型别名（21）

### `CanvasSize`

```ts
export interface CanvasSize {
  width: number
  height: number
}
```

来源：`src/engine/types.ts:29`

### `DocumentPatch`

```ts
export type DocumentPatch =
  | {
      op: 'add' | 'replace'
      path: readonly DocumentPathSegment[]
      value: unknown
    }
  | {
      op: 'remove'
      path: readonly DocumentPathSegment[]
    }
```

来源：`src/core/document/patch.ts:11`

### `DocumentPathSegment`

```ts
export type DocumentPathSegment = string | number
```

文档补丁的**唯一形状定义**。

原先住在 `engine/types.ts`，于是 `core` 的 command / history / transaction 都得反向 import
`engine`（最低层依赖上层）。补丁是文档模型的一部分，定义必须留在 core；
`engine/types.ts` 只是再导出一次，保持既有 import 路径不变。

来源：`src/core/document/patch.ts:9`

### `EditorEngine`

```ts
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
  
  fitViewport?(padding?: readonly number[]): boolean | void
  
  setZoom?(zoom: number): void
  
  renderDocumentRgba?(options?: { transparent?: boolean; rect?: { x: number; y: number; width: number; height: number } }): Promise<{ width: number; height: number; data: Uint8ClampedArray } | undefined>
  
  bindLayerFrameCanvas?(layerId: string, canvas: HTMLCanvasElement | null): void
  refreshLayerFrame?(layerId: string): void
  getLayerFrameCanvas?(layerId: string): HTMLCanvasElement | undefined
  restoreLayerFrame?(layerId: string): void
  getLayerDocumentBounds?(layerId: string): { x: number; y: number; width: number; height: number } | undefined
  setInteractionMode?(mode: 'select' | 'mask-brush' | 'pan'): void
  setResizeMode?(mode: ResizeMode): void
  
  setBackgroundPreview?(mode: BackgroundPreviewMode, options?: import('./types.js').BackgroundPreviewOptions): void
  setDrawingTool?(tool: LeaferDrawingTool): void
  
  setToolOwnsPointer?(owns: boolean): void
  setDrawingStyle?(style: DrawingStyle): void
  setMaskBrushStyle?(style: MaskBrushStyle): void
  clearMaskBrushPreview?(): void
  /**

```

来源：`src/engine/contract.ts:17`

### `EditorRendererAdapter`

```ts
export interface EditorRendererAdapter {
  mount(container: HTMLElement): Promise<void>
  unmount(): Promise<void>
  replaceDocument(document: EditorDocument): Promise<void>
  applyPatches?(document: EditorDocument, patches: readonly DocumentPatch[]): Promise<boolean>
  setViewport(viewport: ViewportState): void
  getViewport?(): ViewportState
  
  fitViewport?(padding?: readonly number[]): boolean | void
  
  setZoom?(zoom: number): void
  
  renderDocumentRgba?(options?: { transparent?: boolean; rect?: { x: number; y: number; width: number; height: number } }): Promise<{ width: number; height: number; data: Uint8ClampedArray } | undefined>
  
  bindLayerFrameCanvas?(layerId: string, canvas: HTMLCanvasElement | null): void
  refreshLayerFrame?(layerId: string): void
  getLayerFrameCanvas?(layerId: string): HTMLCanvasElement | undefined
  restoreLayerFrame?(layerId: string): void
  getLayerDocumentBounds?(layerId: string): { x: number; y: number; width: number; height: number } | undefined
  setInteractionMode?(mode: 'select' | 'mask-brush' | 'pan'): void
  setResizeMode?(mode: ResizeMode): void
  setDrawingTool?(tool: LeaferDrawingTool): void
  
  setToolOwnsPointer?(owns: boolean): void
  setDrawingStyle?(style: DrawingStyle): void
  setMaskBrushStyle?(style: MaskBrushStyle): void
  
  setBackgroundPreview?(mode: BackgroundPreviewMode): void
  clearMaskBrushPreview?(): void

```

Engine-neutral boundary for browser renderer adapters.

来源：`src/engine/renderer-adapter.ts:32`

### `EngineCapabilityId`

```ts
export type EngineCapabilityId = string
```

来源：`src/engine/types.ts:3`

### `EngineEventMap`

```ts
export interface EngineEventMap {
  resizeModeChanged: { mode: ResizeMode }
  selectionChanged: { layerIds: readonly string[] }
  viewportChanged: ViewportState
  interactionStarted: {
    mode: 'move' | 'resize' | 'rotate' | 'skew'
    layerIds: readonly string[]
  }
  interactionCommitted: { patches: readonly DocumentPatch[]; label?: string }
  error: { error: unknown }
}
```

来源：`src/engine/types.ts:56`

### `EngineFactory`

```ts
export interface EngineFactory {
  create(): EditorEngine
}
```

来源：`src/engine/engine-factory.ts:3`

### `ExportOptions`

```ts
export interface ExportOptions {
  format: 'image/png' | 'image/jpeg' | 'image/webp'
  quality?: number
  multiplier?: number
}
```

来源：`src/engine/types.ts:42`

### `HitTestResult`

```ts
export interface HitTestResult {
  layerId: string
  point: Point
}
```

来源：`src/engine/types.ts:34`

### `LeaferCanvasBridge`

```ts
export interface LeaferCanvasBridge extends EditorRendererAdapter {}
```

来源：`src/engine/leafer/leafer-canvas-bridge.ts:33`

### `LeaferEngineDependencies`

```ts
export interface LeaferEngineDependencies {
  createBridge(): LeaferCanvasBridge
}
```

来源：`src/engine/leafer/leafer-engine.ts:19`

### `PhotoCraftCommandExecutor`

```ts
export interface PhotoCraftCommandExecutor {
  execute(command: PhotoCraftCommandDescriptor): Promise<void>
}
```

来源：`src/engine/photocraft/photocraft-command-adapter.ts:7`

### `PhotoCraftDocumentProjection`

```ts
export interface PhotoCraftDocumentProjection {
  readonly schemaVersion: 1
  readonly id: string
  readonly metadata: { [key: string]: PhotoCraftJsonValue }
  readonly canvas: { [key: string]: PhotoCraftJsonValue }
  readonly rootLayerIds: readonly string[]
  readonly layers: { [key: string]: { [key: string]: PhotoCraftJsonValue } }
  readonly assets: { [key: string]: { [key: string]: PhotoCraftJsonValue } }
  readonly guides: readonly { [key: string]: PhotoCraftJsonValue }[]
  readonly extensionData?: { [key: string]: PhotoCraftJsonValue }
}
```

来源：`src/engine/photocraft/photocraft-types.ts:11`

### `PhotoCraftEngineOptions`

```ts
export interface PhotoCraftEngineOptions {
  createRuntime: () => PhotoCraftRuntime | Promise<PhotoCraftRuntime>
}
```

来源：`src/engine/photocraft/photocraft-types.ts:43`

### `PhotoCraftExportPayload`

```ts
export type PhotoCraftExportPayload = Blob | ArrayBuffer | Uint8Array
```

来源：`src/engine/photocraft/photocraft-types.ts:41`

### `PhotoCraftJsonValue`

```ts
export type PhotoCraftJsonValue =
  | null
  | string
  | number
  | boolean
  | PhotoCraftJsonValue[]
  | { [key: string]: PhotoCraftJsonValue }
```

来源：`src/engine/photocraft/photocraft-types.ts:3`

### `PhotoCraftRuntime`

```ts
export interface PhotoCraftRuntime {
  readonly version: string
  mount?(container: HTMLElement): Promise<void>
  unmount?(): Promise<void>
  initialize(): Promise<void>
  setDocument(document: PhotoCraftDocumentProjection): Promise<void>
  applyPatches?(patches: readonly DocumentPatch[], document?: PhotoCraftDocumentProjection): Promise<void>
  setViewport?(viewport: ViewportState): void | Promise<void>
  export(options: ExportOptions): Promise<PhotoCraftExportPayload>
  dispose(): Promise<void>
}
```

The only boundary between canvasforge/editor and a PhotoCraft implementation.

An implementation may internally hold Rust/WASM, egui, GPU, or browser
objects, but none of those objects are allowed to cross this interface.

来源：`src/engine/photocraft/photocraft-types.ts:29`

### `Point`

```ts
export interface Point {
  x: number
  y: number
}
```

来源：`src/engine/types.ts:19`

### `ResizeMode`

```ts
export type ResizeMode = 'size' | 'scale'
```

编辑器的 resize 模式：`size` 以宽高驱动（Text 在既有字号下重排），`scale`
施加非破坏性的 transform scale。用户用 Shift+Z 显式切换，默认 `size`。

来源：`src/engine/types.ts:52`

### `ViewportState`

```ts
export interface ViewportState {
  zoom: number
  pan: Point
}
```

来源：`src/engine/types.ts:24`
