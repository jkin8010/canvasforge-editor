<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/guide/engine/ · 版本 v0.4.0-alpha · 源文件 docs/guide/engine.md -->

# 渲染引擎

渲染是可替换的。核心只认 `EditorEngine` 这份契约，"用 Leafer 还是自己写 WebGL"是宿主的选择。

## 契约

```ts
export interface EditorEngine {
  readonly id: string
  readonly contractVersion: string
  readonly capabilities: ReadonlySet<EngineCapabilityId>

  mount(container: HTMLElement): void
  unmount(): void

  setDocument(document: EditorDocument): void
  applyPatches(patches: readonly DocumentPatch[]): void

  setViewport(viewport: ViewportState): void
  getViewport?(): ViewportState
  fitViewport?(padding?: number): void
  setZoom?(zoom: number): void

  renderDocumentRgba?(options?: RenderDocumentOptions): Promise<RenderDocumentRgbaResult>

  bindLayerFrameCanvas?(layerId: string, canvas: HTMLCanvasElement): void
  refreshLayerFrame?(layerId: string): void
  getLayerFrameCanvas?(layerId: string): HTMLCanvasElement | null
  restoreLayerFrame?(layerId: string, canvas: HTMLCanvasElement): void
  getLayerDocumentBounds?(layerId: string): LayerDocumentBounds | null

  setInteractionMode?(mode: 'select' | 'mask-brush' | 'pan'): void
  setResizeMode?(mode: ResizeMode): void
}
```

带 `?` 的都是**可选能力**。调用方必须先声明式地查 `capabilities`，而不是"调用完 catch 一下"——否则缺能力的引擎会安静地什么都不做。

## 工厂

```ts
export interface EngineFactory {
  create(): EditorEngine
}
```

`createEngineFactory(create)` 是最朴素的实现，主要用来补默认值与做类型约束。随包提供的 Leafer 引擎：

```ts
import { createLeaferEngine } from '@jkin8010/canvasforge-editor/engine-leafer'

const engineFactory = createLeaferEngine()          // 无需参数：内部自建浏览器 Canvas 桥
const engine = engineFactory.create()
engine.setDocument(doc)
engine.mount(container)
engine.fitViewport?.(16)
```

要自定义 Canvas 桥（比如把多层合成为离屏画布）用底层实现：

```ts
import { LeaferEngine, type LeaferCanvasBridge } from '@jkin8010/canvasforge-editor/engine-leafer'

const engine = new LeaferEngine({
  createBridge: (): LeaferCanvasBridge => myBridge,
})
```

## 两个引擎实现

| 工厂 | 包内路径 | 说明 |
| --- | --- | --- |
| `createLeaferEngine()` | `/engine-leafer` | 基于 leafer-ui，浏览器环境，随包发布 |
| `createPhotoCraftEngine(options)` | `/engine` | 需要宿主注入 `createRuntime`，适合自有渲染运行时 |

`DEFAULT_RESIZE_MODE` 是 `setResizeMode` 的默认值，宿主只需在需要时覆盖。

## EditorRendererAdapter

历史代码里会遇到 `EditorRendererAdapter`：接口与 `EditorEngine` 同形，额外多两个方法：

```ts
replaceDocument(document: EditorDocument): void
applyPatches(document: EditorDocument, patches: readonly DocumentPatch[]): boolean   // 返回是否真的变化
```

差别是它**接收文档参数**而不是自己持有文档——便于在 React 里做受控渲染。新代码优先用 `EditorEngine`。

## 写自己的引擎

1. 实现 `EditorEngine`，把真正支持的能力放进 `capabilities`。
2. `contractVersion` 填 `EDITOR_CONTRACT_VERSION`（当前 `1.1.0`）。版本不同意味着补丁语义或调用顺序变了，宿主会走降级路径。
3. `setDocument` 与 `applyPatches` 必须都能处理**同一个文档的增量**：`applyPatches` 拿到的是与当前文档匹配的补丁，不是全量重绘的借口。
4. `unmount` 要真的释放监听器与画布。React 严格模式会挂载两次，泄漏会立刻现形。
5. 用合同测试兜底：

```ts
import { defineEngineContractTests } from '@jkin8010/canvasforge-editor/testing'

defineEngineContractTests('my-engine', () => myFactory)
```

`defineEngineContractTests` 接受 `EngineFactory`，或用 `{ factory, createContainer }` 提供自定义挂载容器（jsdom 里需要有真实尺寸的容器）。它跑的是所有引擎都该满足的行为，而不是某个实现的细节。

## 常见坑

| 现象 | 原因 |
| --- | --- |
| 画布尺寸是 0 | 容器没有显式尺寸；引擎在 `mount` 时读到 `0x0` |
| 第二次挂载白屏 | `unmount` 没解绑 ResizeObserver / 没清空容器 |
| 补丁应用后错位 | `applyPatches` 当作全量重绘或忽略了 `parentId` 顺序 |
| 导出空白 | `renderDocumentRgba` 未实现却直接调用；先查 `capabilities` |
| React 严格模式下闪烁 | 工厂每次 render 新建，引擎被反复创建销毁 |
