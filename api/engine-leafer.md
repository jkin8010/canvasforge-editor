<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/api/engine-leafer/ · 版本 v0.4.1-alpha · 源文件 由 src 的公开导出类型生成 -->

# Leafer 引擎

> 基于 leafer-ui 的渲染引擎适配层。

- 导入路径：`@jkin8010/canvasforge-editor/engine-leafer`
- 源码入口：`src/engine/leafer/index.ts`
- 导出符号：4 个，来自 3 个模块

本页由 `pnpm docs:api` 从类型声明实时抽取，不作手工编辑。

## 函数（1）

### `createLeaferEngine`

```ts
function createLeaferEngine(): EngineFactory
```

来源：`src/engine/leafer/create-leafer-engine.ts:6`

## 类（1）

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

## 类型别名（2）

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
