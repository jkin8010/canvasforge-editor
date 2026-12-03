<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/engine/ · 版本 v0.4.1-alpha · 源文件 docs/04-editor-architecture/engine.md -->

# Engine Contract

- 状态：已实现
- 最后验证：2026-10-30
- 事实来源：`src/engine`、`src/testing`、`tests/engine`
- 关联：[ADR 0002](../adr/0002-fabric-render-adapter.md)（历史决策，Fabric 适配器已下线）

> **2026-10-30 引擎收敛：只保留 LeaferJS。** Fabric 适配器（`src/engine/fabric/`）、
> `@jkin8010/canvasforge-editor/engine-fabric` 导出和 `fabric` 依赖已全部移除；`?engine=fabric`
> 不再被识别（项目未上线，无需兼容旧链接）。Contract 仍然是引擎无关的开放接口，
> 未来接入新引擎不受此次收敛影响。
>
> 移除前先做了等价覆盖核对：Fabric 专属的 6 条 E2E（`clipping-fabric`、
> `clip-fabric-live`、`clipping-render` 中的 Fabric 分支）在 Leafer 侧均有对应
> 覆盖（`clipping-raster`、`clipping-semantics`、`clipping-edge`、
> `clipping-dnd`、`clipping-types`），确认后才删除。

## 目标

Editor 在启动时选择渲染引擎，而不要求 Core、Plugin、Canonical Document 或 React Workspace 随引擎变化。运行时热切换不在范围内。

## 必需接口

```ts
interface EditorEngine {
  readonly id: string
  readonly contractVersion: string
  readonly capabilities: ReadonlySet<EngineCapabilityId>

  mount(container: HTMLElement): Promise<void>
  unmount(): Promise<void>
  setDocument(document: EditorDocument): Promise<void>
  applyPatches(patches: DocumentPatch[]): Promise<void>
  setViewport(viewport: ViewportState): void
  /** 可选：原生“适应窗口”（padding = [top, right, bottom, left]）。 */
  fitViewport?(padding?: readonly number[]): void
  /** 可选：原生缩放到指定比例（围绕画布中心）。 */
  setZoom?(zoom: number): void
  hitTest(point: Point): HitTestResult[]
  setSelection(ids: string[]): void
  export(options: ExportOptions): Promise<Blob>
  subscribe<E extends EngineEvent>(
    event: E,
    listener: EngineEventListener<E>,
  ): Unsubscribe
  getCapability<T>(id: EngineCapabilityId): T | undefined
}
```

Base Contract 只包含每个编辑会话都需要的行为，不包含原生对象访问或 Engine Serialization。

视口手势（滚轮缩放/平移、空格/中键拖拽、双指捏合）由引擎原生实现；`fitViewport` / `setZoom`
是可选的原生入口。`setViewport` 只用于宿主显式设置（恢复会话、居中），引擎通过
`viewportChanged` 事件把原生手势结果回写给 UI，React 覆盖层不再自己计算 pan/zoom。

## 可选 Capability

Text Editing、Crop、Brush、Mask 和 Filter 应以语义化、强类型 Capability 暴露。Tool 声明所需 Capability；Adapter 不支持时，UI 应禁用对应 Tool，而不是访问 Fabric API 绕过边界。

## 公共 API 禁止项

- `getNativeEngine` 或同类 Escape Hatch
- Engine 原生对象引用
- Fabric、Konva、Leafer 等实现类型
- 通用 Engine-specific Option Bag
- Engine-owned Project JSON
- 封闭的 `EngineType` Enum

Adapter ID 使用开放字符串，增加新引擎不需要修改 Core。

## Engine Factory

```ts
import { createLeaferEngine } from '@jkin8010/canvasforge-editor/engine-leafer'

const engineFactory = createLeaferEngine()
```

当前只提供 Leafer 适配器（见文首的引擎收敛说明）。

切换 Engine 需要从 Canonical Document 重建 Editor Session；Selection 和未完成交互不会热迁移。

## Contract Test Suite

`defineEngineContractTests` 验证 Mount/Unmount、Document Projection、Patch 顺序、Hit Test、Selection、Viewport、Event、Export、Capability 和清理行为。任何新 Adapter 与测试 Adapter 都必须通过同一套测试。

浏览器 Adapter 可以通过 Harness 的 `createContainer` 提供真实 DOM Container，便携测试 Adapter 可以只传 `EngineFactory`。

## Native Mask

图像、shape、text 的自遮罩统一投影为「内容元素 + Leafer native mask 元素」的 Box：

- 栅格 mask：`mask: 'grayscale'`（alpha 模式 `'pixel'`）；
- 矢量 mask：shape 用 `'path'`、text 用 `'pixel'`，源图层矩阵由 `inv(owner) * source` 得到；
- 反相栅格预烘焙；反相矢量仅对 image 走 SVG 单图兜底，shape/text 反相仍保留旧投影；
- linked vector mask 用 `maskRelativeCache` 保持目标移动时的相对矩阵；
- 源图层（`sourceLayerId`）不参与主画布投影，但保留在文档中；Mask Editor 的 vector 模式直接编辑该图层。

## Export

导出以原生场景为唯一渲染源：`renderDocumentRgba({ transparent })` 用 `tree.export` 渲染文档矩形，
不包含 Editor、选框、工具栏等 sky 层覆盖物；`transparent` 时临时清空页面 Frame 的 fill。

- PNG：RGBA → 浏览器 Canvas 中间 PNG → Rust/WASM 编码器；
- JPEG/WebP：RGBA → Squoosh（`@jsquash/jpeg` / `@jsquash/webp`）浏览器端编码；Squoosh 失败时回退 Rust；
- APNG：不要求初始文档本身是 APNG；导出会扫描所有可见图像层，只要其中存在多帧 APNG，就逐帧把解码帧
  绑定到对应图层（`bindLayerFrameCanvas`）、原生渲染，再交给 Rust `apngEncode` 组装。因此“静态图片/空白画布
  中新增一张 APNG”导出后也是动画 APNG；静态层在每帧中保持不变。
  导出会暂存并恢复播放器已绑定的 frame canvas；没有播放器时用 `restoreLayerFrame` 让 paint 回到原始
  静态图，避免导出后画布停在最后一帧。逐帧 canvas 使用 **APNG 自身画布尺寸**，而不是图层显示尺寸；
  否则 Leafer 会再按图层宽度缩放一次，导出里的 APNG 会被缩小两次。

  APNG 体积优化：第 0 帧编码完整画布（静态背景 + 首帧），后续帧只编码动画图层并集矩形，
  并用 `dispose=background` 清空矩形后重绘；矩形覆盖超过画布 92% 时回退全帧。帧矩形来自
  `getLayerDocumentBounds`，APNG 容器由 `apng-encode.ts` 直接组装（IHDR/acTL/fcTL/IDAT/fdAT/IEND），
  不依赖 Rust 的全画布 apngEncode。
- 动画 WebP：同一逐帧渲染结果用 Squoosh 无损编码，再由内置 WebP muxer 写 `VP8X/ANIM/ANMF`
  （不依赖原生 webpmux）；`.webp` 下载即动画。

Squoosh 的 wasm 作为 `src/react/export/squoosh/*.wasm` 随包发布，通过 `new URL(..., import.meta.url)` 定位，
避免 `?url` 在 tsc/Node 消费者侧失效。

## 当前限制

Adapter 对合法 Patch Batch 的处理必须以原子性与正确性优先；增量更新属于内部优化，不能改变 Patch、Event 或 Canonical State 语义。
