<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/api/main/ · 版本 v0.4.1-alpha · 源文件 由 src 的公开导出类型生成 -->

# 主入口

> 默认入口：契约版本号加 core / engine / processor 三个面的再导出。

- 导入路径：`@jkin8010/canvasforge-editor`
- 源码入口：`src/index.ts`
- 导出符号：524 个，来自 91 个模块

本页由 `pnpm docs:api` 从类型声明实时抽取，不作手工编辑。

## 函数（161）

### `acceptProposedPatch`

```ts
function acceptProposedPatch(manager: CommandManager, context: CommandContext, patch: ProposedPatch, acceptedOperationIndexes?: readonly number[]): Promise<void>
```

来源：`src/core/commands/ai-result-command.ts:117`

### `addLayerToTree`

```ts
function addLayerToTree(document: EditorDocument, layer: EditorLayer, index?: number): void
```

来源：`src/core/document/layer-tree.ts:353`

### `apngFrameDataUrl`

```ts
function apngFrameDataUrl(frame: Pick<ApngDecodedFrame, 'pngBase64'>): string
```

来源：`src/processor/apng-frame-types.ts:46`

### `applyDepthDistortion`

```ts
function applyDepthDistortion(uv: LocalWarpPoint, depth: number, strength: number): LocalWarpPoint
```

把深度扰动应用到归一化纹理坐标（供采样使用）。

来源：`src/core/texture/spatial.ts:153`

### `applyMaskToAlpha`

```ts
function applyMaskToAlpha(sourceAlpha: number, maskValue: number, parameters: MaskCompositionParameters): number
```

来源：`src/core/contracts/pixel-contract.ts:63`

### `applyTextureMatrix`

```ts
function applyTextureMatrix(matrix: TextureMatrix, u: number, v: number): LocalWarpPoint | undefined
```

对归一化纹理坐标 (u,v) 应用矩阵（含透视除法）。

来源：`src/core/texture/geometry.ts:109`

### `assertAssetRevision`

```ts
function assertAssetRevision(asset: DocumentAsset, expected: string): void
```

来源：`src/core/contracts/asset-revision.ts:23`

### `assertScopedJobCurrent`

```ts
function assertScopedJobCurrent(scopes: ScopedJobScopes, token: ScopedJobToken, message = 'Scoped job is stale; the result was discarded'): void
```

作业结果已过期时抛出 `AbortError`，调用方据此静默丢弃结果。

来源：`src/core/contracts/scoped-job.ts:52`

### `beginScopedJob`

```ts
function beginScopedJob(scopes: ScopedJobScopes, scopeId: string, documentId?: string): ScopedJobToken
```

记录作业开始时的 scope 会话修订。作业返回后必须用
`isScopedJobCurrent` / `assertScopedJobCurrent` 校验，否则结果不得写回。

来源：`src/core/contracts/scoped-job.ts:38`

### `calculateAlignmentGuides`

```ts
function calculateAlignmentGuides(moving: AlignmentBounds, references: readonly AlignmentBounds[], threshold = 8): AlignmentGuide[]
```

来源：`src/core/document/alignment-guides.ts:26`

### `calculateEffectiveMask`

```ts
function calculateEffectiveMask(maskValue: number, parameters: MaskCompositionParameters): EffectiveMaskResult
```

来源：`src/core/contracts/pixel-contract.ts:50`

### `checkLocalWarpResultFreshness`

```ts
function checkLocalWarpResultFreshness(requested: LocalWarpRevisionRef & { readonly baseRevision?: string; readonly algorithmVersion?: number; readonly warpRevision?: number }, current: LocalWarpRevisionRef & { readonly baseRevision?: string; readonly algorithmVersion?: number; readonly warpRevision?: number }): LocalWarpFreshnessVerdict
```

校验迟到结果是否仍可提交：比较请求时的完整 revision 快照与当前快照。

只消费纯数据，不读全局状态；`undefined` 与 `undefined` 视为相等（可选字段）。

来源：`src/core/warp/revision.ts:47`

### `clampScale`

```ts
function clampScale(value: number): number
```

来源：`src/core/document/transform-constraints.ts:50`

### `clampSkew`

```ts
function clampSkew(value: number): number
```

Prevent skew from reaching the tan() singularity at +/- 90 degrees.

来源：`src/core/document/transform-constraints.ts:62`

### `classifyProcessorError`

```ts
function classifyProcessorError(error: unknown): ClassifiedProcessorError
```

把任意抛出物归类成稳定错误码 + 参数 + 诊断详情（**不做任何英文消息匹配**）。

来源：`src/processor/error-codes.ts:113`

### `clearLocalAssetUrls`

```ts
function clearLocalAssetUrls(): void
```

来源：`src/core/assets/local-assets.ts:27`

### `collectLocalWarpErrorCodes`

```ts
function collectLocalWarpErrorCodes(result: LocalWarpValidationResult): LocalWarpErrorCode[]
```

收集错误码（去重、保持出现顺序），便于 UI 决定展示哪条提示。

来源：`src/core/warp/definition.ts:291`

### `combineSelection`

```ts
function combineSelection(current: SelectionState | undefined, incoming: SelectionState, operation: SelectionOperation): SelectionState
```

Combines pixel-selection intent without doing image processing in Editor
Core. Raster boolean operations are represented as a serializable expression
and are materialized by the Image Processor when a Mask asset is requested.

来源：`src/core/selection/selection-operations.ts:12`

### `computeLocalWarpAffectedArea`

```ts
function computeLocalWarpAffectedArea(definition: Pick<LocalWarpDefinition, 'space' | 'bounds' | 'controlPoints'>, assetSize?: { readonly width: number; readonly height: number }): LocalWarpAffectedArea
```

受影响区域 = 源 bounds ∪ 目标 bounds（控制点当前坐标的 AABB）。

- 只做几何并集，**不与 Mask、不与资产矩形求交**：限定像素范围由 `influence` 与
  `maskAssetId` / `selectionDefinition` 表达，在 Processor 与 UI overlay 阶段再求交；
- `exceedsSource` 表示并集是否越出源资产矩形 `[0,w] × [0,h]`（`layer` 空间下有意义；
  `document-selection` 空间没有资产尺寸，恒为 `false`，由调用方另行判断）。

`layer` 空间下调用方应传入源资产尺寸（`assetSize`）；不传则不做越界判断。

来源：`src/core/warp/grid.ts:264`

### `computeLocalWarpGeometryKey`

```ts
function computeLocalWarpGeometryKey(definition: LocalWarpDefinition): string
```

计算几何指纹：**只**包含决定几何结果的字段。

包含：坐标空间、bounds、列/行、每个控制点的 (column,row)、源坐标、当前坐标、
插值算法、边界模式与算法版本。

**不包含**：`previewQuality`、`renderQuality`（质量只影响计算质量）、以及
`maskAssetId` / `selectionDefinition`（影响像素范围，但不改变网格几何）。
同一个 key 对任意质量档位都必须相同。

来源：`src/core/warp/revision.ts:98`

### `computeLocalWarpTargetBounds`

```ts
function computeLocalWarpTargetBounds(controlPoints: readonly LocalWarpControlPoint[]): LocalWarpRect
```

控制点当前坐标的 AABB；空数组返回退化矩形（位于原点、宽高为 0）。

来源：`src/core/warp/grid.ts:278`

### `constrainTransform`

```ts
function constrainTransform(input: TransformConstraintInput): ConstrainedTransform
```

来源：`src/core/document/transform-constraints.ts:32`

### `createAbortError`

```ts
function createAbortError(message: string): Error
```

来源：`src/core/contracts/scoped-job.ts:24`

### `createAddRasterMaskPatches`

```ts
function createAddRasterMaskPatches(document: EditorDocument, layerId: string): { patches: DocumentPatch[]; maskId?: string; assetId?: string }
```

来源：`src/core/document/mask-types.ts:345`

### `createAttachRasterMaskPatches`

```ts
function createAttachRasterMaskPatches(document: EditorDocument, layerId: string, attachment: RasterMaskAttachment): { patches: DocumentPatch[]; maskId?: string; assetId?: string; error?: string }
```

来源：`src/core/document/mask-types.ts:150`

### `createDeleteLayerPatches`

```ts
function createDeleteLayerPatches(document: EditorDocument, layerIds: readonly string[]): DocumentPatch[]
```

来源：`src/core/document/layer-tree.ts:313`

### `createDuplicateLayerPatches`

```ts
function createDuplicateLayerPatches(document: EditorDocument, layerId: string): { patches: DocumentPatch[]; duplicatedLayerId?: string }
```

来源：`src/core/document/layer-tree.ts:253`

### `createEmptyDocument`

```ts
function createEmptyDocument(input: CreateEmptyDocumentInput): EditorDocument
```

来源：`src/core/document/create-empty-document.ts:3`

### `createEngineFactory`

```ts
function createEngineFactory(create: () => EditorEngine): EngineFactory
```

来源：`src/engine/engine-factory.ts:7`

### `createGroupLayerPatches`

```ts
function createGroupLayerPatches(document: EditorDocument, layerIds: readonly string[]): { patches: DocumentPatch[]; groupId?: string }
```

来源：`src/core/document/layer-tree.ts:128`

### `createImageDocument`

```ts
function createImageDocument(input: CreateImageDocumentInput): EditorDocument
```

来源：`src/core/document/create-image-document.ts:26`

### `createLeaferEngine`

```ts
function createLeaferEngine(): EngineFactory
```

来源：`src/engine/leafer/create-leafer-engine.ts:6`

### `createLocalWarpControlPointIndex`

```ts
function createLocalWarpControlPointIndex(controlPoints: readonly LocalWarpControlPoint[]): LocalWarpControlPointIndex
```

来源：`src/core/warp/grid.ts:192`

### `createLocalWarpDefinition`

```ts
function createLocalWarpDefinition(input: CreateLocalWarpDefinitionInput): LocalWarpDefinition
```

创建一个规范化后的 `LocalWarpDefinition`。

只做结构规范化（补齐默认值、`position` 缺省取 `source`），**不做几何校验**：
校验请调用 `validateLocalWarpDefinition`。这样创建的网格（如列/行超限）仍可被手工构造
用于测试错误分支。

来源：`src/core/warp/definition.ts:89`

### `createLocalWarpGrid`

```ts
function createLocalWarpGrid(bounds: LocalWarpRect, columns: number, rows: number): LocalWarpGridResult<LocalWarpGridTopology>
```

按 `columns × rows` 生成规则网格节点（行优先）。

节点源坐标按 `bounds` 均分推导：`x = bounds.x + column * cellWidth`，
边界列/行精确落在 `bounds` 命中矩形边缘（避免浮点累积导致最后一列偏移）。
`columns < 2` 或 `rows < 2`（无法形成单元格）时返回 `undefined`。

来源：`src/core/warp/grid.ts:68`

### `createLocalWarpGridFromDefinition`

```ts
function createLocalWarpGridFromDefinition(definition: Pick<LocalWarpDefinition, 'bounds' | 'columns' | 'rows' | 'space'>): LocalWarpGridResult<LocalWarpGridTopology>
```

由定义推导网格拓扑（`space` 原样带出；bounds 取定义的 `bounds`）。

来源：`src/core/warp/grid.ts:123`

### `createLocalWarpIndexLayout`

```ts
function createLocalWarpIndexLayout(columns: number, rows: number): LocalWarpGridResult<LocalWarpGridIndexLayout>
```

生成索引布局（不依赖 bounds）。

来源：`src/core/warp/grid.ts:105`

### `createMaskGroupFromLayerPatches`

```ts
function createMaskGroupFromLayerPatches(document: EditorDocument, layerId: string): { patches: DocumentPatch[]; groupId?: string; error?: string }
```

Moves an existing image-layer mask to a dedicated Mask Group container.

来源：`src/core/document/layer-tree.ts:187`

### `createMoveLayerIntoGroupPatches`

```ts
function createMoveLayerIntoGroupPatches(document: EditorDocument, layerId: string, groupId: string): DocumentPatch[]
```

来源：`src/core/document/layer-tree.ts:85`

### `createMoveLayerPatches`

```ts
function createMoveLayerPatches(document: EditorDocument, layerId: string, direction: 'up' | 'down'): DocumentPatch[]
```

来源：`src/core/document/layer-tree.ts:36`

### `createPhotoCraftEngine`

```ts
function createPhotoCraftEngine(options: PhotoCraftEngineOptions): EngineFactory
```

来源：`src/engine/photocraft/create-photocraft-engine.ts:6`

### `createPlaneMatrix`

```ts
function createPlaneMatrix(definition: TextureDraftDefinition): TextureMatrix | undefined
```

平面贴图：构造把单位方形映射到目标矩形的仿射矩阵。

纹理坐标 (u,v) 先按纹理尺寸缩放到目标像素尺度（`scale`），旋转 `rotation`，
再平移到 `offset`。u/v = 0 对应目标空间里纹理的左上角。

来源：`src/core/texture/geometry.ts:45`

### `createProcessorAssetPatches`

```ts
function createProcessorAssetPatches(assetId: string, result: AssetResult): Promise<readonly DocumentPatch[]>
```

来源：`src/processor/processor-result.ts:48`

### `createProcessorDocumentAsset`

```ts
function createProcessorDocumentAsset(assetId: string, result: AssetResult): Promise<DocumentAsset>
```

来源：`src/processor/processor-result.ts:66`

### `createProcessorResultPatches`

```ts
function createProcessorResultPatches(document: EditorDocument, layerId: string, result: AssetResult, options: ProcessorResultPatchOptions = {}): Promise<{ assetId: string; patches: readonly DocumentPatch[] }>
```

Converts a processor result into a portable document update. The result is
embedded as a data asset so undo/redo does not depend on a transient WASM
buffer or an external URL that may later disappear.

来源：`src/processor/processor-result.ts:15`

### `createProjectReader`

```ts
function createProjectReader(): ProjectReader
```

来源：`src/core/project/project-reader.ts:8`

### `createProjectWriter`

```ts
function createProjectWriter(): ProjectWriter
```

来源：`src/core/project/project-writer.ts:7`

### `createQuadMatrix`

```ts
function createQuadMatrix(quad: TextureQuad): TextureMatrix | undefined
```

四角透视：构造把单位方形映射到四边形的单应矩阵。

采用标准的单位方形 → 四边形闭式解（Heckbert）：
先取投影变换矩阵 P，再对四角求 dx/dy 修正，得到 H = T · P。
四边形退化（面积过小）或非凸时返回 `undefined`，由调用方报错。

来源：`src/core/texture/geometry.ts:75`

### `createRasterMaskFromLayerPatches`

```ts
function createRasterMaskFromLayerPatches(document: EditorDocument, targetLayerId: string, sourceLayerId: string): { patches: DocumentPatch[]; error?: string }
```

Converts a sibling shape/text layer into a non-destructive raster mask for
an image layer. The source layer remains in the document (hidden after the
conversion) so the operation is reversible and inspectable.

来源：`src/core/document/mask-types.ts:242`

### `createRemoveRasterMaskPatches`

```ts
function createRemoveRasterMaskPatches(document: EditorDocument, layerId: string): DocumentPatch[]
```

来源：`src/core/document/mask-types.ts:392`

### `createRenameLayerPatches`

```ts
function createRenameLayerPatches(document: EditorDocument, layerId: string, name: string): DocumentPatch[]
```

来源：`src/core/document/layer-tree.ts:117`

### `createReorderLayerPatches`

```ts
function createReorderLayerPatches(document: EditorDocument, layerId: string, targetLayerId: string): DocumentPatch[]
```

来源：`src/core/document/layer-tree.ts:62`

### `createRustWasmProcessingBackend`

```ts
function createRustWasmProcessingBackend(options: RustWasmProcessorOptions = {}): RustWasmProcessorBackend
```

导出 backend 工厂：Host 需要在自己的层包装它（例如 Playground 的状态跟踪、
或宿主应用的错误上报），而不是被迫复制整套操作映射。

来源：`src/processor/rust-wasm/processor.ts:66`

### `createRustWasmProcessor`

```ts
function createRustWasmProcessor(options: RustWasmProcessorOptions = {}): ImageProcessor
```

创建 Rust/WASM 图像处理器。

由 Host 调用，再把结果作为 `processor` 传给 `EditorWorkspace`。

```ts
const processor = createRustWasmProcessor({
  wasmUrl: '/_next/static/rust-wasm/rust_wasm_processor_bg.wasm',
})
```

未初始化时 `capabilities` 为空，编辑器会据此禁用依赖像素处理的功能
（导出、滤镜、局部网格等）而不是静默失败。

来源：`src/processor/rust-wasm/processor.ts:58`

### `createRustWasmProcessorBackend`

```ts
function createRustWasmProcessorBackend(host: RustWasmProcessorHost, options: RustWasmProcessorBackendOptions = {}): RustWasmProcessorBackend
```

Converts the browser-side WASM facade into the generic processor backend.
Blob conversion happens at this boundary; no Rust/WASM object is exposed to
Editor Core or persisted in the document.

来源：`src/processor/rust-wasm-backend.ts:41`

### `createSelectionFromMask`

```ts
function createSelectionFromMask(document: EditorDocument, layerId: string): { selection?: SelectionState; error?: string }
```

来源：`src/core/document/mask-types.ts:88`

### `createSelectionMaskPatches`

```ts
function createSelectionMaskPatches(document: EditorDocument, layerId: string, selection: SelectionState, options: SelectionMaskOptions = {}): { patches: DocumentPatch[]; maskId?: string; assetId?: string; error?: string }
```

Converts a materialized raster selection into a layer-mask attachment.
Vector and composite selections must be rasterized by the image processor
before they can become a pixel mask.

来源：`src/core/document/mask-types.ts:121`

### `createServiceToken`

```ts
function createServiceToken<T>(id: string): ServiceToken<T>
```

来源：`src/core/services/service-token.ts:10`

### `createTextureMatrix`

```ts
function createTextureMatrix(definition: TextureDraftDefinition): TextureMatrix | undefined
```

按定义选模式构造**单一单应矩阵**。

`mesh` 没有对应矩阵：网格逐单元双线性映射，无法用单个 3×3 单应表达。
网格预览请用 `sampleTextureMesh`，不要在这里伪造一个近似矩阵。

来源：`src/core/texture/geometry.ts:125`

### `createUngroupLayerPatches`

```ts
function createUngroupLayerPatches(document: EditorDocument, groupId: string): DocumentPatch[]
```

来源：`src/core/document/layer-tree.ts:227`

### `createUpdateMaskPatches`

```ts
function createUpdateMaskPatches(document: EditorDocument, layerId: string, update: MaskStateUpdate): { patches: DocumentPatch[]; error?: string }
```

来源：`src/core/document/mask-types.ts:60`

### `createVectorMaskPatches`

```ts
function createVectorMaskPatches(document: EditorDocument, targetLayerId: string, sourceLayerId: string): DocumentPatch[]
```

来源：`src/core/document/mask-types.ts:207`

### `defaultRasterizer`

```ts
function defaultRasterizer(): RasterizeToPng | undefined
```

默认光栅化器必须**稳定同一实例**，否则按实例隔离的缓存每次都是新的、命中率恒为 0。
无 DOM 环境返回 `undefined`（且不记忆，方便测试随后 stub 出浏览器能力）。

来源：`src/processor/raster-input.ts:78`

### `depthScaleAt`

```ts
function depthScaleAt(depth: number, strength: number): number
```

计算某个归一化位置的**深度缩放系数**。

来源：`src/core/texture/spatial.ts:133`

### `describeErrorChain`

```ts
function describeErrorChain(error: unknown): string
```

原始内部消息链（含 `cause`），供诊断与 `<details>` 次要展示。
它**不是**用户主文案：UI 只把它放在折叠的"详情"里。

来源：`src/processor/error-codes.ts:132`

### `describePatches`

```ts
function describePatches(patches: readonly DocumentPatch[], document: EditorDocument): readonly string[]
```

把补丁翻译成人能读的变更清单，用于动作悬停预览。

为什么不是"视觉预览"：视觉预览只有两条路——临时真改文档（会污染 History，
或需要给核心加一个 preview 通道），或在画布上叠覆盖层（要动渲染管线）。
两者成本都不低；而绝大多数误点是可以靠"看清会改成什么"避免的，
所以先给信息预览，把昂贵的视觉预览留到确有需要时再做。

来源：`src/core/actions/types.ts:77`

### `downconvertPng16`

```ts
function downconvertPng16(image: Png16Image, options: DownconvertOptions = {}): DownconvertResult
```

把 16 位解码结果降为 8 位 RGBA。

- RGB 输入会补 alpha = 255；
- alpha 通道永远只量化，不参与色调映射（它不是光强）；
- 不修改入参。

来源：`src/core/color/downconvert.ts:55`

### `ensureRasterPng`

```ts
function ensureRasterPng(bytes: Uint8Array, options: RasterizeInputOptions = {}, rasterize: RasterizeToPng | undefined = defaultRasterizer()): Promise<Uint8Array>
```

保证字节是 Rust/WASM 可解码的 PNG。

来源：`src/processor/raster-input.ts:156`

### `findCandidate`

```ts
function findCandidate(context: DesignActionContext, kind: string, label: string): DesignActionCandidate | undefined
```

按 kind + label 找候选；找不到返回 undefined（调用方据此报 ACTION_NOT_FOUND）。

来源：`src/core/actions/types.ts:137`

### `findLocalWarpControlPoint`

```ts
function findLocalWarpControlPoint(definition: Pick<LocalWarpDefinition, 'controlPoints'>, id: string): LocalWarpControlPoint | undefined
```

按稳定 ID 查找控制点。

来源：`src/core/warp/grid.ts:210`

### `findLocalWarpControlPointAt`

```ts
function findLocalWarpControlPointAt(definition: Pick<LocalWarpDefinition, 'controlPoints'>, column: number, row: number): LocalWarpControlPoint | undefined
```

按 (column,row) 查找控制点。

来源：`src/core/warp/grid.ts:218`

### `findOperation`

```ts
function findOperation(id: string): OperationDeclaration | undefined
```

来源：`src/core/capabilities/operation-matrix.ts:73`

### `finiteAngle`

```ts
function finiteAngle(value: number, fallback = 0): number
```

Keep rotation representable without forcing a user-entered angle to wrap.

来源：`src/core/document/transform-constraints.ts:57`

### `getAssetRevision`

```ts
function getAssetRevision(asset: DocumentAsset): string
```

来源：`src/core/contracts/asset-revision.ts:19`

### `getLocalAssetUrl`

```ts
function getLocalAssetUrl(key: string): string | undefined
```

来源：`src/core/assets/local-assets.ts:11`

### `hasLocalAssetUrl`

```ts
function hasLocalAssetUrl(key: string): boolean
```

来源：`src/core/assets/local-assets.ts:15`

### `hasSpatialEffect`

```ts
function hasSpatialEffect(data: TextureSpatialData | undefined): boolean
```

空间数据是否真的会影响投影（全部缺省时投影等价于普通平面贴图）。

来源：`src/core/texture/spatial.ts:117`

### `imageAssetSizeNotice`

```ts
function imageAssetSizeNotice(bytes: number): string | undefined
```

超限时给用户看的一句话；没超限返回 undefined。

来源：`src/core/assets/image-asset-limits.ts:19`

### `importLegacyDocument`

```ts
function importLegacyDocument(input: unknown, options: LegacyImportOptions): LegacyImportResult
```

来源：`src/core/legacy/import-legacy-document.ts:332`

### `inspectPngWithRust`

```ts
function inspectPngWithRust(bytes: Uint8Array, options: RustWasmProcessorOptions = {}): Promise<{ width: number; height: number }>
```

来源：`src/processor/rust-wasm/processor.ts:230`

### `isAbortError`

```ts
function isAbortError(error: unknown): boolean
```

来源：`src/core/contracts/scoped-job.ts:30`

### `isAiJobCurrentInScope`

```ts
function isAiJobCurrentInScope(request: AiJobRequest, current: { documentId: string; input: AiJobInputRevision }, scopes: Pick<HistoryScopeManager, 'isCurrent'>): boolean
```

Validates a job against the live scope registry, including scope closure.

来源：`src/core/contracts/ai-job-contract.ts:62`

### `isAiResultCurrent`

```ts
function isAiResultCurrent(request: AiJobRequest, current: { documentId: string; scopeId: string; sessionRevision: number; input: AiJobInputRevision }): boolean
```

来源：`src/core/contracts/ai-job-contract.ts:48`

### `isBlendMode`

```ts
function isBlendMode(value: string): value is BlendMode
```

来源：`src/core/document/blend-modes.ts:29`

### `isConfidenceSufficient`

```ts
function isConfidenceSufficient(confidence: number, minimum: number | undefined): boolean
```

置信度是否足以采用深度。

低置信度区域**必须**退化为平面：否则噪声会被放大成假的起伏，
用户既无法解释也无法修正。

来源：`src/core/texture/spatial.ts:146`

### `isImageAssetSizeAllowed`

```ts
function isImageAssetSizeAllowed(bytes: number): boolean
```

该字节数是否在允许范围内。

来源：`src/core/assets/image-asset-limits.ts:14`

### `isLayerEffectivelyLocked`

```ts
function isLayerEffectivelyLocked(document: EditorDocument, layerId: string): boolean
```

来源：`src/core/document/layer-tree.ts:431`

### `isLayerEffectivelyVisible`

```ts
function isLayerEffectivelyVisible(document: EditorDocument, layerId: string): boolean
```

来源：`src/core/document/layer-tree.ts:427`

### `isLocalWarpPointAffected`

```ts
function isLocalWarpPointAffected(definition: Pick<LocalWarpDefinition, 'space' | 'bounds' | 'controlPoints'>, point: { readonly x: number; readonly y: number }, assetSize?: { readonly width: number; readonly height: number }): boolean
```

点是否落在受影响区域内（源 bounds ∪ 目标 bounds，闭区间）。

注意：这里是**轴对齐包围盒**判定（用于 culling、命中测试与增量重绘范围），
不代表网格内的精确映射域；精确判定需要由 Processor 的逆映射完成。

来源：`src/core/warp/grid.ts:316`

### `isLocalWarpPointInRect`

```ts
function isLocalWarpPointInRect(point: { readonly x: number; readonly y: number }, rect: LocalWarpRect): boolean
```

点是否落在（闭区间）矩形内。

来源：`src/core/warp/grid.ts:244`

### `isLocalWarpRectAffected`

```ts
function isLocalWarpRectAffected(definition: Pick<LocalWarpDefinition, 'space' | 'bounds' | 'controlPoints'>, rect: LocalWarpRect, assetSize?: { readonly width: number; readonly height: number }): boolean
```

矩形是否完全落在受影响区域内（用于判断某个脏区是否需要重算）。

来源：`src/core/warp/grid.ts:327`

### `isLocalWarpResultCurrent`

```ts
function isLocalWarpResultCurrent(requested: LocalWarpRevisionRef & { readonly baseRevision?: string; readonly algorithmVersion?: number; readonly warpRevision?: number }, current: LocalWarpRevisionRef & { readonly baseRevision?: string; readonly algorithmVersion?: number; readonly warpRevision?: number }): boolean
```

便利判定：迟到结果是否仍然有效。

来源：`src/core/warp/revision.ts:63`

### `isMcpAutonomous`

```ts
function isMcpAutonomous(toolName: string): boolean
```

某个 MCP 工具是否被判定为「可独立完成」。

来源：`src/core/capabilities/operation-matrix.ts:82`

### `isPngBytes`

```ts
function isPngBytes(bytes: Uint8Array): boolean
```

来源：`src/processor/raster-input.ts:112`

### `isQuadSelfIntersecting`

```ts
function isQuadSelfIntersecting(quad: TextureQuad): boolean
```

判断四边形是否自交（蝴蝶形），自交时透视映射会翻转，必须拒绝。

来源：`src/core/texture/geometry.ts:237`

### `isScopedJobCurrent`

```ts
function isScopedJobCurrent(scopes: ScopedJobScopes, token: ScopedJobToken): boolean
```

scope 仍存在、会话修订未推进、文档未变时才为 true。

来源：`src/core/contracts/scoped-job.ts:47`

### `isValidLocalWarpDefinition`

```ts
function isValidLocalWarpDefinition(value: unknown): value is LocalWarpDefinition
```

便捷判定：定义是否通过校验。

来源：`src/core/warp/definition.ts:286`

### `isValidTextureDefinition`

```ts
function isValidTextureDefinition(definition: TextureDraftDefinition): boolean
```

便捷谓词。

来源：`src/core/texture/geometry.ts:367`

### `legacyLayerSize`

```ts
function legacyLayerSize(record: LegacyRecord): LayerSize
```

来源：`src/core/legacy/legacy-transform.ts:30`

### `legacyPivot`

```ts
function legacyPivot(record: LegacyRecord): NormalizedPoint
```

来源：`src/core/legacy/legacy-transform.ts:23`

### `legacyTransform`

```ts
function legacyTransform(record: LegacyRecord): Transform
```

来源：`src/core/legacy/legacy-transform.ts:41`

### `linearToSrgb`

```ts
function linearToSrgb(value: number): number
```

线性光（0..1）-> sRGB 编码值（0..1）。

来源：`src/core/color/transfer.ts:21`

### `linearToSrgb16`

```ts
function linearToSrgb16(value: number): number
```

线性（0..1）-> 16 位 sRGB，夹取并四舍五入。

来源：`src/core/color/transfer.ts:43`

### `linearToSrgb8`

```ts
function linearToSrgb8(value: number): number
```

线性（0..1）-> 8 位 sRGB，四舍五入并夹取。

来源：`src/core/color/transfer.ts:32`

### `listApplicableActions`

```ts
function listApplicableActions(context: DesignActionContext): readonly DesignActionDefinition[]
```

列出当前上下文里可用的动作族。

来源：`src/core/actions/types.ts:127`

### `listCandidates`

```ts
function listCandidates(context: DesignActionContext): readonly DesignActionCandidate[]
```

列出当前上下文里所有候选（扁平）。

来源：`src/core/actions/types.ts:132`

### `listLocalWarpCellCorners`

```ts
function listLocalWarpCellCorners(columns: number, rows: number): readonly LocalWarpCellCorners[]
```

全部双线性单元（行优先）。

来源：`src/core/warp/grid.ts:168`

### `loadRegisteredLocalAsset`

```ts
function loadRegisteredLocalAsset(key: string): Promise<Blob | undefined>
```

来源：`src/core/assets/local-assets.ts:36`

### `localWarpCellCoordinate`

```ts
function localWarpCellCoordinate(columns: number, rows: number, index: number): { readonly column: number; readonly row: number } | undefined
```

线性下标 → 网格下标；越界返回 `undefined`。

来源：`src/core/warp/grid.ts:143`

### `localWarpCellCorners`

```ts
function localWarpCellCorners(columns: number, rows: number, column: number, row: number): LocalWarpGridResult<LocalWarpCellCorners>
```

单个双线性单元的四角节点下标；单元越界返回 `undefined`。

来源：`src/core/warp/grid.ts:153`

### `localWarpNodeIndex`

```ts
function localWarpNodeIndex(columns: number, rows: number, column: number, row: number): number | undefined
```

网格下标 → 行优先线性下标；越界返回 `undefined`。

来源：`src/core/warp/grid.ts:131`

### `mapRgb`

```ts
function mapRgb(rgb: readonly [number, number, number], fn: (value: number) => number): [number, number, number]
```

对 RGB 三元组批量应用算子。

来源：`src/core/color/transfer.ts:65`

### `meshArea`

```ts
function meshArea(mesh: TextureMeshTransform): number
```

网格四边形的有向面积之和（绝对值），用于判退化。

来源：`src/core/texture/geometry.ts:351`

### `moveLayerInTree`

```ts
function moveLayerInTree(document: EditorDocument, layerId: string, parentId: string | null, index?: number): void
```

来源：`src/core/document/layer-tree.ts:369`

### `normalizeGuidedMattingRoi`

```ts
function normalizeGuidedMattingRoi(roi: GuidedMattingRoi, width: number, height: number): GuidedMattingRoi
```

来源：`src/processor/guided-matting.ts:3`

### `onDesignActionsReset`

```ts
function onDesignActionsReset(hook: () => void): () => void
```

订阅「注册表被重置」事件。

幂等注册入口（如 ensureBuiltinDesignActions）用它清掉自己的 flag，
这样重置后重新调用仍然生效——不用再要求测试额外调用一个 reset flag 的函数。

返回退订函数：订阅方持有的是进程级数组，HMR 或卸载时不退订会让闭包一直留着。

来源：`src/core/actions/types.ts:151`

### `operationsByOwner`

```ts
function operationsByOwner(owner: AutomationOwner): readonly OperationDeclaration[]
```

来源：`src/core/capabilities/operation-matrix.ts:77`

### `parseLegacyCanvas`

```ts
function parseLegacyCanvas(input: unknown): LegacyParseResult
```

来源：`src/core/legacy/parse-legacy-canvas.ts:46`

### `parseProjectManifest`

```ts
function parseProjectManifest(serialized: string): ProjectManifest
```

来源：`src/core/project/project-format.ts:28`

### `processorErrorKey`

```ts
function processorErrorKey(code: ProcessorErrorCode, params?: Readonly<Record<string, string>>): string
```

处理器错误码 → i18n key（带参数时选对应模板）。

来源：`src/processor/error-codes.ts:49`

### `projectPhotoCraftDocument`

```ts
function projectPhotoCraftDocument(document: EditorDocument): PhotoCraftDocumentProjection
```

Creates a detached JSON projection for the runtime boundary.

The projection intentionally keeps canvasforge's stable layer ids, ordering,
transforms and mask references. It does not carry class instances,
Fabric objects, Rust handles, or a reference to the canonical document.

来源：`src/engine/photocraft/photocraft-document.ts:11`

### `quadSignedArea`

```ts
function quadSignedArea(quad: TextureQuad): number
```

四边形有向面积（正 = 顺时针/屏幕坐标 y 向下时的一致朝向）。

来源：`src/core/texture/geometry.ts:225`

### `rasterBytes`

```ts
function rasterBytes(source: {
  readonly blob: Blob
  readonly mimeType?: string
  readonly width?: number
  readonly height?: number
}): Promise<Uint8Array>
```

处理器边界上“Blob → 可解码 PNG 字节”的唯一实现。

`createRustWasmProcessorBackend` 与 playground 的宿主后端都调用它，避免两处各自
复制字节提取逻辑（正是这种复制让 playground 长期绕过归一化）。

来源：`src/processor/raster-input.ts:98`

### `readProjectDocument`

```ts
function readProjectDocument(input: string | Blob): Promise<EditorDocument>
```

来源：`src/core/project/project-reader.ts:17`

### `registerBuiltinDesignActions`

```ts
function registerBuiltinDesignActions(): void
```

来源：`src/core/actions/builtin/index.ts:15`

### `registerDesignAction`

```ts
function registerDesignAction(definition: DesignActionDefinition): void
```

来源：`src/core/actions/types.ts:119`

### `registerLocalAssetLoader`

```ts
function registerLocalAssetLoader(loader: ((key: string) => Promise<Blob | undefined>) | undefined): void
```

React 层启动时注入 IndexedDB loader；core 的 AssetResolver 默认使用它。

来源：`src/core/assets/local-assets.ts:32`

### `registerLocalAssetUrl`

```ts
function registerLocalAssetUrl(key: string, objectUrl: string): void
```

来源：`src/core/assets/local-assets.ts:7`

### `reinhardToneMap`

```ts
function reinhardToneMap(linear: number): number
```

Reinhard 色调映射：L / (1 + L)。

优点是完全单调、无参数、结果恒在 [0,1)；缺点是高光压缩偏平。
作为基线算子足够，复杂观感交给后续算子，不在这里猜。

来源：`src/core/color/transfer.ts:53`

### `reinhardToneMapExposed`

```ts
function reinhardToneMapExposed(linear: number, exposure: number): number
```

带曝光的 Reinhard：先乘曝光再压缩。

来源：`src/core/color/transfer.ts:59`

### `rejectProposedPatch`

```ts
function rejectProposedPatch(context: CommandContext, patch: ProposedPatch): void
```

来源：`src/core/commands/ai-result-command.ts:150`

### `releaseLocalAssetUrl`

```ts
function releaseLocalAssetUrl(key: string): void
```

释放注册表并 revoke object URL（IndexedDB 中的字节不删除）。

来源：`src/core/assets/local-assets.ts:20`

### `removeLayerFromTree`

```ts
function removeLayerFromTree(document: EditorDocument, layerId: string): void
```

来源：`src/core/document/layer-tree.ts:391`

### `resetDesignActionsForTests`

```ts
function resetDesignActionsForTests(): void
```

仅供测试：清空注册表，并通知订阅方复位各自的幂等标志。

来源：`src/core/actions/types.ts:160`

### `resolveBrowserRasterizer`

```ts
function resolveBrowserRasterizer(): RasterizeToPng | undefined
```

返回可用的浏览器光栅化器；在无 DOM 的环境（node/vitest）返回 `undefined`。

来源：`src/processor/raster-input.ts:123`

### `resolveDocumentAssetUrl`

```ts
function resolveDocumentAssetUrl(asset: Pick<DocumentAsset, 'source'> | undefined): string | undefined
```

同步解析：data→data URL、external→url、local→注册的 object URL、host→undefined。

来源：`src/core/assets/local-assets.ts:41`

### `sampleTextureMesh`

```ts
function sampleTextureMesh(mesh: TextureMeshTransform, x: number, y: number): { readonly u: number; readonly v: number } | undefined
```

网格贴图的逆映射：目标空间点 → 归一化纹理坐标 `(u, v)`。

与 Rust 侧 `MeshInverse::to_texture` 同一算法（逐单元解双线性），
保证预览与最终合成落在同一几何上。未命中任何单元返回 `undefined`。

来源：`src/core/texture/geometry.ts:137`

### `serializeProjectManifest`

```ts
function serializeProjectManifest(manifest: Pick<ProjectManifest, 'document' | 'preview' | 'agentProvenance'>): string
```

来源：`src/core/project/project-format.ts:18`

### `srgb16ToLinear`

```ts
function srgb16ToLinear(value: number): number
```

16 位 sRGB -> 线性（0..1）。

来源：`src/core/color/transfer.ts:37`

### `srgb8ToLinear`

```ts
function srgb8ToLinear(value: number): number
```

8 位 sRGB -> 线性（0..1）。

来源：`src/core/color/transfer.ts:27`

### `srgbToLinear`

```ts
function srgbToLinear(value: number): number
```

sRGB 编码值（0..1）-> 线性光（0..1）。

来源：`src/core/color/transfer.ts:15`

### `toCanvasBlendMode`

```ts
function toCanvasBlendMode(value: BlendMode): Exclude<BlendMode, 'normal'>
```

来源：`src/core/document/blend-modes.ts:37`

### `toLocalWarpRevisionRef`

```ts
function toLocalWarpRevisionRef(definition: LocalWarpDefinition): Required<LocalWarpRevisionRef> & {
  readonly baseRevision: string
  readonly algorithmVersion: number
  readonly warpRevision: number
}
```

从定义中提取完整 revision 快照（用于创建请求与创建结果）。

来源：`src/core/warp/revision.ts:71`

### `unionAlignmentBounds`

```ts
function unionAlignmentBounds(bounds: readonly AlignmentBounds[]): AlignmentBounds | undefined
```

来源：`src/core/document/alignment-guides.ts:17`

### `unionRect`

```ts
function unionRect(left: LocalWarpRect, right: LocalWarpRect): LocalWarpRect
```

两个矩形的并集（任一为空矩形时返回另一个）。

来源：`src/core/warp/grid.ts:297`

### `validateAdjustment`

```ts
function validateAdjustment(adjustment: AdjustmentDefinition): string[]
```

来源：`src/core/document/mask-types.ts:448`

### `validateAdjustmentDefinition`

```ts
function validateAdjustmentDefinition(adjustment: AdjustmentDefinition): string[]
```

来源：`src/core/document/adjustment-types.ts:18`

### `validateBlendMode`

```ts
function validateBlendMode(value: string): string[]
```

来源：`src/core/document/blend-modes.ts:33`

### `validateGuidedMattingInput`

```ts
function validateGuidedMattingInput(input: GuidedMattingInput): readonly string[]
```

来源：`src/processor/guided-matting.ts:11`

### `validateLayerTree`

```ts
function validateLayerTree(document: EditorDocument): string[]
```

来源：`src/core/document/layer-tree.ts:400`

### `validateLocalWarpDefinition`

```ts
function validateLocalWarpDefinition(value: unknown): LocalWarpValidationResult
```

校验一份 `LocalWarpDefinition`（fail closed）。

返回 `{ ok: true, value }` 或 `{ ok: false, errors }`；`errors` 至少一条，
顺序按检查阶段固定（字段 → 网格 → 控制点 → 能力），便于 UI 稳定展示。

来源：`src/core/warp/definition.ts:151`

### `validateMask`

```ts
function validateMask(mask: LayerMask): string[]
```

来源：`src/core/document/mask-types.ts:435`

### `validateMaskComposition`

```ts
function validateMaskComposition(parameters: MaskCompositionParameters): void
```

来源：`src/core/contracts/pixel-contract.ts:38`

### `validateMaskDisplay`

```ts
function validateMaskDisplay(parameters: MaskDisplayParameters): void
```

来源：`src/core/contracts/pixel-contract.ts:44`

### `validatePatch`

```ts
function validatePatch(context: CommandContext, patch: ProposedPatch): void
```

来源：`src/core/commands/ai-result-command.ts:35`

### `validatePixelDescription`

```ts
function validatePixelDescription(description: PixelDescription): void
```

来源：`src/core/contracts/pixel-contract.ts:33`

### `validateSelectionDefinition`

```ts
function validateSelectionDefinition(definition: SelectionDefinition): string[]
```

来源：`src/core/selection/selection-operations.ts:32`

### `validateSpatialData`

```ts
function validateSpatialData(data: TextureSpatialData | undefined): SpatialDataValidation
```

校验空间辅助数据。

只校验**语义自洽性**（单位/范围），不校验资产是否存在——
资产存在性是宿主职责（它才知道当前文档里有什么）。

来源：`src/core/texture/spatial.ts:86`

### `validateTextureDefinition`

```ts
function validateTextureDefinition(definition: TextureDraftDefinition): TextureValidationResult
```

完整的贴图定义校验（fail closed）。

返回**全部**错误而不是第一个，方便 UI 一次列出所有问题。

来源：`src/core/texture/geometry.ts:258`

### `withLocalWarpControlPosition`

```ts
function withLocalWarpControlPosition(definition: LocalWarpDefinition, pointId: string, position: { readonly x: number; readonly y: number }): LocalWarpDefinition
```

控制点变化：返回 `warpRevision + 1` 的新定义（不可变更新）。

只要 `position` 有实际变化才递增；无变化时原样返回同一引用，避免产生空事务。

来源：`src/core/warp/revision.ts:145`

### `withLocalWarpQuality`

```ts
function withLocalWarpQuality(definition: LocalWarpDefinition, quality: { readonly previewQuality?: LocalWarpDefinition['previewQuality']; readonly renderQuality?: LocalWarpDefinition['renderQuality'] }): LocalWarpDefinition
```

只改质量档位：返回新对象，几何指纹不变（供 UI/测试断言）。

来源：`src/core/warp/revision.ts:129`

## 类（20）

### `AssetResolver`

```ts
export class AssetResolver {
  constructor(private readonly options: AssetResolverOptions = {}) {}

  async resolve(asset: DocumentAsset): Promise<ResolvedAsset> {
    const blob = await this.resolveBlob(asset)
    return { id: asset.id, blob, source: asset.source }
  }

  private async resolveBlob(asset: DocumentAsset): Promise<Blob> {
    if (asset.source.kind === 'data') {
      const comma = asset.source.data.indexOf(',')
      if (comma < 0) throw new Error(`Invalid data asset: ${asset.id}`)
      const header = asset.source.data.slice(0, comma)
      const body = asset.source.data.slice(comma + 1)
      const isBase64 = header.endsWith(';base64')
      const bytes = isBase64
        ? Uint8Array.from(atob(body), (character) => character.charCodeAt(0))
        : new TextEncoder().encode(decodeURIComponent(body))
      return new Blob([bytes], { type: asset.mimeType })
    }
    if (asset.source.kind === 'local') {
      const loader = this.options.resolveLocalAsset ?? loadRegisteredLocalAsset
      const localBlob = await loader(asset.source.key)
      if (!localBlob) throw new Error(`Local asset not found: ${asset.id} (${asset.source.key})`)
      return localBlob
    }
    const blob = asset.source.kind === 'host'
      ? await this.options.resolveHostAsset?.(asset.source.id)
      : await (this.options.fetchExternalAsset
        ? this.options.fetchExternalAsset(asset.source.url)
        : fetch(asset.source.url).then((response) => {
          if (!response.ok) throw new Error(`Asset request failed: ${response.status}`)
          return response.blob()
        }))

```

来源：`src/core/assets/asset-resolver.ts:16`

### `CommandManager`

```ts
export class CommandManager {
  private readonly transactions: TransactionManager

  
  constructor(
    private readonly context: CommandContext,
    options: { history?: HistoryManager } = {},
  ) {
    this.transactions = new TransactionManager(context, options.history)
  }

  async execute(
    command: Command,
    patches: readonly DocumentPatch[],
    options: { baseRevision?: number; mergeKey?: string } = {},
  ): Promise<void> {
    await this.transactions.run({
      kind: 'command',
      label: command.label,
      id: command.id,
      baseRevision: options.baseRevision,
      mergeKey: options.mergeKey ?? command.mergeKey,
    }, patches)
  }

  async executeWorkflow(
    command: Command,
    patches: readonly DocumentPatch[],
    options: {
      kind?: 'workflow' | 'ai-result'
      source?: 'user' | 'editor-agent' | 'system'
      baseRevision?: number

```

来源：`src/core/commands/command-manager.ts:7`

### `EditorSessionScope`

```ts
export class EditorSessionScope {
  private alive = true

  constructor(readonly scopeId: string) {}

  get isAlive(): boolean {
    return this.alive
  }

  
  start(): void {
    this.alive = true
  }

  
  end(): void {
    this.alive = false
  }

  
  assertAlive(message: string = EDITOR_SESSION_ENDED_MESSAGE): void {
    if (!this.alive) throw createAbortError(message)
  }

  
  cancelInFlight(canceller: JobScopeCanceller | null | undefined, reason: string): void {

```

来源：`src/core/contracts/editor-session-scope.ts:22`

### `ExtensionRegistry`

```ts
export class ExtensionRegistry<T extends ExtensionContribution> {
  private readonly contributions = new Map<string, T>()

  constructor(private readonly kind: string) {}

  register(contribution: T): Unregister {
    if (this.contributions.has(contribution.id)) {
      throw new Error(`Duplicate ${this.kind} id: ${contribution.id}`)
    }

    this.contributions.set(contribution.id, contribution)
    let registered = true

    return () => {
      if (!registered) return
      registered = false
      this.contributions.delete(contribution.id)
    }
  }

  get(id: string): T | undefined {
    return this.contributions.get(id)
  }

  list(): readonly T[] {
    return Object.freeze([...this.contributions.values()])
  }

  clear(): void {
    this.contributions.clear()
  }
}
```

来源：`src/core/registry/extension-registry.ts:7`

### `HistoryManager`

```ts
export class HistoryManager {
  private readonly undoStack: HistoryTransaction[] = []
  private readonly redoStack: HistoryTransaction[] = []
  private readonly now: () => number
  private readonly mergeWindowMs: number

  constructor(options: HistoryManagerOptions = {}) {
    this.now = options.now ?? (() => Date.now())
    const mergeWindowMs = options.mergeWindowMs ?? DEFAULT_HISTORY_MERGE_WINDOW_MS
    
    if (!Number.isFinite(mergeWindowMs) || mergeWindowMs < 0) {
      throw new RangeError(`mergeWindowMs must be a finite, non-negative number, got ${mergeWindowMs}`)
    }
    this.mergeWindowMs = mergeWindowMs
  }

  record(transaction: HistoryTransaction, options: HistoryRecordOptions = {}): void {
    const mergeKey = options.mergeKey ?? transaction.mergeKey

    const provided = transaction.committedAt
    const at = provided !== undefined && Number.isFinite(provided) ? provided : this.now()
    if (this.tryMerge(transaction, mergeKey, at)) return
    this.undoStack.push({
      ...transaction,
      ...(mergeKey === undefined ? {} : { mergeKey }),
      committedAt: at,
      mergeCount: transaction.mergeCount ?? 1,
    })

```

来源：`src/core/history/history-manager.ts:44`

### `HistoryScopeManager`

```ts
export class HistoryScopeManager {
  private readonly scopes = new Map<string, ActiveHistoryScope>()
  private readonly issuedScopeIds = new Set<string>()
  private activeScopeId: string | undefined

  open(descriptor: HistoryScopeDescriptor): ActiveHistoryScope {
    if (this.issuedScopeIds.has(descriptor.scopeId)) throw new Error(`History scope id has already been used: ${descriptor.scopeId}`)
    const scope: ActiveHistoryScope = { ...descriptor, sessionRevision: 0, history: new HistoryManager() }
    this.issuedScopeIds.add(scope.scopeId)
    this.scopes.set(scope.scopeId, scope)
    this.activeScopeId = scope.scopeId
    return scope
  }

  close(scopeId: string): void {
    if (!this.scopes.delete(scopeId)) throw new Error(`Unknown history scope: ${scopeId}`)
    if (this.activeScopeId === scopeId) this.activeScopeId = undefined
  }

  activate(scopeId: string): ActiveHistoryScope {
    const scope = this.get(scopeId)
    this.activeScopeId = scopeId
    return scope
  }

  get(scopeId: string): ActiveHistoryScope {
    const scope = this.scopes.get(scopeId)
    if (!scope) throw new Error(`Unknown history scope: ${scopeId}`)
    return scope
  }

  getActive(): ActiveHistoryScope | undefined {
    return this.activeScopeId ? this.scopes.get(this.activeScopeId) : undefined
  }

```

来源：`src/core/contracts/history-scope.ts:29`

### `ImageProcessorError`

```ts
export class ImageProcessorError extends Error {
  readonly code: 'NOT_INITIALIZED' | 'UNSUPPORTED' | 'RUNTIME_ERROR'
  readonly capability?: ProcessorCapability

  constructor(
    code: ImageProcessorError['code'],
    message: string,
    options?: ErrorOptions & { capability?: ProcessorCapability },
  ) {
    super(message, options)
    this.name = 'ImageProcessorError'
    this.code = code
    this.capability = options?.capability
  }
}
```

来源：`src/processor/image-processor.ts:52`

### `InteractionSessionStore`

```ts
export class InteractionSessionStore {
  private activeSession: InteractionSession | null = null

  begin(options: BeginInteractionSessionOptions): InteractionSession {
    if (this.activeSession) throw new Error('An interaction session is already active')
    this.activeSession = {
      id: options.id,
      label: options.label,
      mode: options.mode,
      nodeIds: [...(options.nodeIds ?? [])],
      startedAt: options.startedAt ?? Date.now(),
      latestPatches: [],
    }
    return this.activeSession
  }

  update(patches: readonly DocumentPatch[]): InteractionSession {
    if (!this.activeSession) throw new Error('No interaction session is active')
    this.activeSession = {
      ...this.activeSession,
      latestPatches: patches.map((patch) => structuredClone(patch)),
    }
    return this.activeSession
  }

  commit(): InteractionSession | undefined {
    const committed = this.activeSession
    this.activeSession = null
    return committed ?? undefined
  }

  cancel(): InteractionSession | undefined {
    const cancelled = this.activeSession
    this.activeSession = null

```

Runtime-only lifecycle for an editor gesture. It deliberately does not own
the document or History; CommandManager remains the persistence boundary.

来源：`src/core/interaction/interaction-session.ts:26`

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

### `PluginManager`

```ts
export class PluginManager {
  private readonly startedPlugins: StartedPlugin[] = []
  private started = false

  constructor(
    private readonly plugins: readonly CoreEditorPlugin[],
    private readonly services: ServiceRegistry = new ServiceRegistry(),
  ) {}

  async start(): Promise<void> {
    if (this.started) return
    const orderedPlugins = this.sortPlugins()

    try {
      for (const plugin of orderedPlugins) {
        const resources: Unregister[] = []
        const context = this.createContext(resources)

        try {
          const cleanup = await plugin.setup(context)
          this.startedPlugins.push({ cleanup: cleanup ?? undefined, resources })
        } catch (error) {
          this.disposeResources(resources)
          throw error
        }
      }
      this.started = true
    } catch (error) {
      await this.stopStartedPlugins()
      throw error
    }
  }

  async stop(): Promise<void> {

```

来源：`src/core/plugins/plugin-manager.ts:14`

### `ProcessorBoundaryError`

```ts
export class ProcessorBoundaryError extends Error {
  readonly code: ProcessorErrorCode
  readonly capability?: ProcessorCapability

  constructor(
    code: ProcessorErrorCode,
    message: string,
    options?: ErrorOptions & { capability?: ProcessorCapability },
  ) {
    super(message, options)
    this.name = 'ProcessorBoundaryError'
    this.code = code
    this.capability = options?.capability
  }
}
```

边界处的显式分类错误：UI 层的守卫（目标在处理期间变化、目标状态不允许等）用它携带稳定 code，
原始英文 message 只作为诊断详情 —— 不再是用户看到的主文案。

来源：`src/processor/error-codes.ts:69`

### `ProcessorFailureInjection`

```ts
export class ProcessorFailureInjection implements ProcessorFailureInjector {
  private readonly isEnabled: () => boolean
  private rule: ProcessorInjectionRule | null = null
  private remaining = 0
  private fired = 0

  constructor(options: ProcessorFailureInjectionOptions = {}) {
    this.isEnabled = options.isEnabled ?? (() => true)
  }

  get enabled(): boolean {
    return this.isEnabled()
  }

  arm(rule: ProcessorInjectionRule): void {
    if (!this.enabled) {
      throw new Error('Processor failure injection is disabled: the injected gate returned false.')
    }
    if (rule.afterJobs !== undefined && (!Number.isInteger(rule.afterJobs) || rule.afterJobs < 0)) {
      throw new Error('Processor failure injection requires afterJobs to be a non-negative integer')
    }
    if (rule.delayMs !== undefined && (!Number.isFinite(rule.delayMs) || rule.delayMs < 0)) {
      throw new Error('Processor failure injection requires delayMs to be a non-negative number')
    }
    if (rule.delayMs === undefined && rule.error === undefined) {
      throw new Error('Processor failure injection requires delayMs or error')
    }
    this.rule = rule
    this.remaining = rule.afterJobs ?? 0
  }

  disarm(): void {
    this.rule = null
    this.remaining = 0

```

来源：`src/processor/processor-failure-injection.ts:65`

### `ProposedPatchError`

```ts
export class ProposedPatchError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
  }
}
```

来源：`src/core/commands/ai-result-command.ts:23`

### `RustWasmImageProcessor`

```ts
export class RustWasmImageProcessor implements ImageProcessor {
  private readonly state: ProcessorSharedState
  private readonly scopeId: string | undefined
  
  private readonly failureInjection: ProcessorFailureInjector | undefined

  constructor(
    private readonly backend: RustWasmProcessorBackend,
    options: {
      sharedState?: ProcessorSharedState
      scopeId?: string
      failureInjection?: ProcessorFailureInjector
    } = {},
  ) {
    this.state = options.sharedState ?? createSharedState()
    this.scopeId = options.scopeId
    this.failureInjection = options.failureInjection
  }

  get version(): string { return this.backend.version }
  get capabilities(): ReadonlySet<ProcessorCapability> { return this.backend.capabilities }

  
  get jobScopeId(): string | undefined { return this.scopeId }

  forScope(scopeId: string): ImageProcessor {
    return new RustWasmImageProcessor(this.backend, {
      sharedState: this.state,
      scopeId,
      failureInjection: this.failureInjection,

```

来源：`src/processor/image-processor.ts:301`

### `ScopedDraftHistory`

```ts
export class ScopedDraftHistory<T> {
  private readonly undoValues: T[] = []
  private readonly redoValues: T[] = []
  private sequence = 0
  private currentValue: T

  constructor(
    private readonly scopes: Pick<HistoryScopeManager, 'record' | 'undo' | 'redo'>,
    readonly scopeId: string,
    initialValue: T,
    private readonly equals: (left: T, right: T) => boolean = Object.is,
  ) {
    this.currentValue = initialValue
  }

  get value(): T { return this.currentValue }
  get canUndo(): boolean { return this.undoValues.length > 0 }
  get canRedo(): boolean { return this.redoValues.length > 0 }

  update(nextValue: T, label = 'Edit draft'): T {
    if (this.equals(this.currentValue, nextValue)) return this.currentValue
    this.scopes.record(this.scopeId, this.createTransaction(label))
    this.undoValues.push(this.currentValue)
    this.redoValues.length = 0
    this.currentValue = nextValue
    return this.currentValue
  }

  undo(): T {
    if (!this.canUndo) return this.currentValue
    const transaction = this.scopes.undo(this.scopeId)
    if (!transaction) return this.currentValue
    this.redoValues.push(this.currentValue)
    this.currentValue = this.undoValues.pop()!

```

In-memory, immutable-value draft history bound to one active HistoryScope.
The caller owns the values and should replace (not mutate) them on update.

来源：`src/core/contracts/scoped-draft-history.ts:8`

### `ServiceRegistry`

```ts
export class ServiceRegistry {
  private readonly services = new Map<ServiceToken<unknown>, unknown>()

  provide<T>(token: ServiceToken<T>, service: T): Unregister {
    if (this.services.has(token)) {
      throw new Error(`Service already provided: ${token.id}`)
    }

    this.services.set(token, service)
    let registered = true

    return () => {
      if (!registered) return
      registered = false
      this.services.delete(token)
    }
  }

  get<T>(token: ServiceToken<T>): T | undefined {
    return this.services.get(token) as T | undefined
  }

  require<T>(token: ServiceToken<T>): T {
    const service = this.get(token)
    if (service === undefined) {
      throw new Error(`Service not provided: ${token.id}`)
    }
    return service
  }

  clear(): void {
    this.services.clear()
  }
}
```

来源：`src/core/services/service-registry.ts:3`

### `TransactionManager`

```ts
export class TransactionManager {
  private openTransaction: OpenTransaction | null = null
  private sequence = 0
  private pendingInteractionPatches: DocumentPatch[] | null = null
  private interactionDrain: Promise<void> | null = null
  
  private jumpInFlight: Promise<void> | null = null
  
  private stepInFlight: HistoryOperation | null = null
  
  private rollbackInFlight = false

  
  constructor(
    private readonly context: CommandContext,
    private readonly history: HistoryManager = new HistoryManager(),
  ) {}

  
  hasOpenTransaction(): boolean {
    return this.openTransaction !== null
  }

  beginTransaction(options: TransactionOptions): string {
    if (this.openTransaction) throw new Error('A transaction is already open')
    if (this.jumpInFlight) throw new Error('Cannot start a transaction while a history jump is in progress')

```

来源：`src/core/transaction/transaction-manager.ts:8`

## 常量与实例（39）

### `ADJUSTMENT_KINDS`

```ts
const ADJUSTMENT_KINDS: readonly ["exposure", "hue-saturation", "invert", "black-and-white", "color-balance"]
```

来源：`src/core/document/adjustment-types.ts:1`

### `BLEND_MODES`

```ts
const BLEND_MODES: readonly ["normal", "source-over", "multiply", "screen", "overlay", "darken", "lighten", "color-dodge", "color-burn", "hard-light", "soft-light", "difference", "exclusion", "hue", "saturation", "color", "luminosity"]
```

Blend modes supported by the canonical document model.

Values intentionally use the Canvas/Fabric compositing names so an engine
can project them without UI-specific translation.

来源：`src/core/document/blend-modes.ts:6`

### `DEFAULT_GRID_SIZE`

```ts
const DEFAULT_GRID_SIZE: 10
```

来源：`src/core/document/transform-constraints.ts:3`

### `DEFAULT_HISTORY_MERGE_WINDOW_MS`

```ts
const DEFAULT_HISTORY_MERGE_WINDOW_MS: 800
```

连续同类操作的合并窗口（毫秒）。

取值依据：Typing / 连续 Transform / 连续 Brush Stroke 的相邻两次提交通常间隔
100–300ms；用户「停手想一下」一般超过 1s。800ms 落在两者之间，既能把连击收进
一条 entry，又不会把两次有意的独立操作粘成一条。

来源：`src/core/history/history-manager.ts:11`

### `DEFAULT_RESIZE_MODE`

```ts
const DEFAULT_RESIZE_MODE: ResizeMode
```

来源：`src/engine/types.ts:54`

### `DEFAULT_SNAP_DISTANCE`

```ts
const DEFAULT_SNAP_DISTANCE: 8
```

来源：`src/core/document/transform-constraints.ts:4`

### `EDITOR_CONTRACT_VERSION`

```ts
const EDITOR_CONTRACT_VERSION: "1.1.0"
```

来源：`src/version.ts:1`

### `EDITOR_SESSION_ENDED_MESSAGE`

```ts
const EDITOR_SESSION_ENDED_MESSAGE: "Editor session ended; the edit was discarded."
```

来源：`src/core/contracts/editor-session-scope.ts:20`

### `HISTORY_LABELS`

```ts
const HISTORY_LABELS: Readonly<{ edit: "Edit"; import: "Import"; aiResult: "AI result"; }>
```

来源：`src/core/history/history-labels.ts:1`

### `LOCAL_WARP_INTERPOLATION`

```ts
const LOCAL_WARP_INTERPOLATION: LocalWarpInterpolation
```

第一版唯一可用的插值算法。

来源：`src/core/warp/types.ts:64`

### `LOCAL_WARP_QUALITIES`

```ts
const LOCAL_WARP_QUALITIES: readonly LocalWarpQuality[]
```

质量档位枚举（供 UI 与校验使用）。

来源：`src/core/warp/types.ts:83`

### `MAX_IMAGE_ASSET_BYTES`

```ts
const MAX_IMAGE_ASSET_BYTES: number
```

图片资产的大小上限。

当前实现把图片读成 data URL 存进文档（base64 约放大 1.33 倍）。一张 7008×4672 的照片
转成字符串约 40MB，浏览器很容易卡死或崩溃。在接入 IndexedDB 分片存储之前，
这里明确拒绝并把上限暴露给宿主去提示用户——而不是等标签页失去响应。

放在编辑器里而不是宿主里：这是**资产存储策略**，换存储方式时只改这一处。

来源：`src/core/assets/image-asset-limits.ts:11`

### `MAX_LAYER_SCALE`

```ts
const MAX_LAYER_SCALE: 100
```

来源：`src/core/document/transform-constraints.ts:6`

### `MAX_MERGED_PATCHES`

```ts
const MAX_MERGED_PATCHES: 2000
```

单条 entry 允许合并到的补丁条数上限。

合并窗口是滚动的（每次合并都刷新 committedAt），一次长按/长笔刷会话可以一直并进同一条
entry；而每次合并都要重建整份补丁数组与 affectedLayerIds 的 Set，成本随 entry 增长呈
平方上升。到点另起一条 entry，给单条 entry 的内存与合并成本一个上界。

来源：`src/core/history/history-manager.ts:20`

### `MAX_SKEW_DEGREES`

```ts
const MAX_SKEW_DEGREES: 89
```

来源：`src/core/document/transform-constraints.ts:7`

### `MIN_LAYER_SCALE`

```ts
const MIN_LAYER_SCALE: 0.01
```

来源：`src/core/document/transform-constraints.ts:5`

### `OPERATION_MATRIX`

```ts
const OPERATION_MATRIX: readonly OperationDeclaration[]
```

来源：`src/core/capabilities/operation-matrix.ts:33`

### `PHOTOCRAFT_CAPABILITIES`

```ts
const PHOTOCRAFT_CAPABILITIES: Readonly<{ readonly documentProjection: "photocraft.document-projection"; readonly export: "photocraft.export"; }>
```

来源：`src/engine/photocraft/photocraft-types.ts:47`

### `PROCESSOR_ERROR_CODES`

```ts
const PROCESSOR_ERROR_CODES: readonly ["processor-unavailable", "operation-unsupported", "document-invalid", "target-changed", "mask-already-present", "mask-save-conflict", "processing-failed", "unknown"]
```

处理器错误的**稳定错误码**（i18n 规范 §2：Core/Processor 返回可本地化的稳定 code 与参数，
UI 在展示层翻译；日志保留 code，**不依赖英文消息匹配**）。

约束：
- code 集中定义、可枚举、不随文案变化；文案只存在于语言包里（`editor.processorError.*`）；
- 归类只看**类型化的 code**（`ImageProcessorError.code` / 后端 facade 的 `code` / 本文件的两个
  边界错误类），**绝不**匹配 `error.message` 的英文；
- 与**面板级**提示区分：例如 P2-1 的交互冲突提示
  `panel.canvasforge.builtin.masks.error.interactionBusy` 由面板自己带 key，不是处理器错误码。

来源：`src/processor/error-codes.ts:15`

### `PROJECT_FORMAT`

```ts
const PROJECT_FORMAT: "canvasforge-project"
```

来源：`src/core/project/project-format.ts:3`

### `PROJECT_VERSION`

```ts
const PROJECT_VERSION: 1
```

来源：`src/core/project/project-format.ts:4`

### `RASTER_CACHE_MAX_ENTRIES`

```ts
const RASTER_CACHE_MAX_ENTRIES: 16
```

每个光栅化器最多保留的缓存条目数（LRU 淘汰最久未使用者）。

来源：`src/processor/raster-input.ts:38`

### `RASTER_CACHE_MAX_PAYLOAD_BYTES`

```ts
const RASTER_CACHE_MAX_PAYLOAD_BYTES: number
```

超过该体积的载荷不进缓存：实测 SVG 载荷 395–841 B，超大输入不该被复制成键。

来源：`src/processor/raster-input.ts:40`

### `TEXTURE_ALGORITHM_VERSION`

```ts
const TEXTURE_ALGORITHM_VERSION: 1
```

贴图算法版本（几何语义变更时递增）。

来源：`src/core/texture/types.ts:158`

### `TEXTURE_BLEND_MODES`

```ts
const TEXTURE_BLEND_MODES: readonly TextureBlendMode[]
```

支持的混合模式。

来源：`src/core/texture/types.ts:170`

### `TEXTURE_MESH_MAX_COLUMNS`

```ts
const TEXTURE_MESH_MAX_COLUMNS: 32
```

网格行列上限（与局部网格变形一致，避免 UI/采样成本失控）。

来源：`src/core/texture/types.ts:164`

### `TEXTURE_MESH_MAX_ROWS`

```ts
const TEXTURE_MESH_MAX_ROWS: 32
```

来源：`src/core/texture/types.ts:165`

### `TEXTURE_MESH_MIN_COLUMNS`

```ts
const TEXTURE_MESH_MIN_COLUMNS: 2
```

来源：`src/core/texture/types.ts:166`

### `TEXTURE_MESH_MIN_ROWS`

```ts
const TEXTURE_MESH_MIN_ROWS: 2
```

来源：`src/core/texture/types.ts:167`

### `TEXTURE_PROJECTION_MODES`

```ts
const TEXTURE_PROJECTION_MODES: readonly TextureProjectionMode[]
```

支持的投影模式。

来源：`src/core/texture/types.ts:161`

### `WARP_ALGORITHM_VERSION`

```ts
const WARP_ALGORITHM_VERSION: 1
```

算法版本；几何语义任何变化都必须递增。

来源：`src/core/warp/types.ts:67`

### `WARP_CAPABILITY_CONTROL_WEIGHT`

```ts
const WARP_CAPABILITY_CONTROL_WEIGHT: "warp.control-weight"
```

预留可选能力：控制点权重（MLS/TPS 使用）。

来源：`src/core/warp/types.ts:164`

### `WARP_CAPABILITY_RULE_GRID`

```ts
const WARP_CAPABILITY_RULE_GRID: "warp.rule-grid"
```

WARP-01 冻结的必需能力：规则网格 + 控制点。

来源：`src/core/warp/types.ts:158`

### `WARP_CAPABILITY_SELECTION_MASK`

```ts
const WARP_CAPABILITY_SELECTION_MASK: "warp.selection-mask"
```

可选能力：Selection/Mask 限定影响区域。

来源：`src/core/warp/types.ts:162`

### `WARP_CAPABILITY_TRANSFORM_COMPOSE`

```ts
const WARP_CAPABILITY_TRANSFORM_COMPOSE: "warp.transform-compose"
```

WARP-01 冻结的必需能力：几何与图层 Transform 可叠加。

来源：`src/core/warp/types.ts:160`

### `WARP_GRID_MAX_COLUMNS`

```ts
const WARP_GRID_MAX_COLUMNS: 64
```

来源：`src/core/warp/types.ts:71`

### `WARP_GRID_MAX_ROWS`

```ts
const WARP_GRID_MAX_ROWS: 64
```

来源：`src/core/warp/types.ts:72`

### `WARP_GRID_MIN_DIVISIONS`

```ts
const WARP_GRID_MIN_DIVISIONS: 1
```

网格拓扑上限（防止 UI/序列化异常产生超大网格把 Processor 拖死）。

来源：`src/core/warp/types.ts:70`

### `WARP_REQUIRED_CAPABILITIES`

```ts
const WARP_REQUIRED_CAPABILITIES: readonly string[]
```

WARP-01 支持的必需能力集合（校验用）。

来源：`src/core/warp/types.ts:167`

## 类型别名（304）

### `ActiveHistoryScope`

```ts
export interface ActiveHistoryScope extends HistoryScopeDescriptor {
  sessionRevision: number
  history: HistoryManager
}
```

来源：`src/core/contracts/history-scope.ts:24`

### `AdjustmentDefinition`

```ts
export interface AdjustmentDefinition {
  id?: string
  kind: AdjustmentKind
  amount: number
  enabled?: boolean
}
```

来源：`src/core/document/adjustment-types.ts:11`

### `AdjustmentKind`

```ts
export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number]
```

来源：`src/core/document/adjustment-types.ts:9`

### `AiJobInputRevision`

```ts
export interface AiJobInputRevision {
  assetId: string
  revision: string
  maskAssetId?: string
  maskRevision?: string
}
```

来源：`src/core/contracts/ai-job-contract.ts:6`

### `AiJobRequest`

```ts
export interface AiJobRequest {
  jobId: string
  documentId: string
  capabilityId: string
  providerId: string
  input: AiJobInputRevision
  scope: AiJobScope
  targetLayerId?: string
  schemaVersion: number
  parameters: Readonly<Record<string, unknown>>
}
```

来源：`src/core/contracts/ai-job-contract.ts:18`

### `AiJobResult`

```ts
export interface AiJobResult {
  jobId: string
  documentId: string
  state: 'preview-ready' | 'accepted'
  input: AiJobInputRevision
  scope: AiJobScope
  assets: readonly AiResultAsset[]
  provenance: { pluginId: string; providerId: string; model?: string; algorithmVersion?: string }
}
```

来源：`src/core/contracts/ai-job-contract.ts:38`

### `AiJobScope`

```ts
export interface AiJobScope {
  scopeId: string
  sessionRevision: number
}
```

来源：`src/core/contracts/ai-job-contract.ts:13`

### `AiJobState`

```ts
export type AiJobState = 'queued' | 'running' | 'preview-ready' | 'accepted' | 'rejected' | 'failed' | 'cancelled' | 'stale'
```

来源：`src/core/contracts/ai-job-contract.ts:4`

### `AiResultAsset`

```ts
export interface AiResultAsset {
  id: string
  kind: 'mask' | 'image' | 'depth' | 'normal'
  revision: string
  description: PixelDescription
  maskMode?: MaskMode
}
```

来源：`src/core/contracts/ai-job-contract.ts:30`

### `AlignmentBounds`

```ts
export interface AlignmentBounds {
  x: number
  y: number
  width: number
  height: number
}
```

来源：`src/core/document/alignment-guides.ts:1`

### `AlignmentGuide`

```ts
export interface AlignmentGuide {
  axis: 'vertical' | 'horizontal'
  position: number
  start: number
  end: number
}
```

来源：`src/core/document/alignment-guides.ts:8`

### `AlphaMode`

```ts
export type AlphaMode = 'none' | 'straight' | 'premultiplied'
```

来源：`src/core/contracts/pixel-contract.ts:3`

### `ApngAlignCanvas`

```ts
export interface ApngAlignCanvas {
  readonly width: number
  readonly height: number
}
```

来源：`src/processor/apng-align-types.ts:25`

### `ApngAlignError`

```ts
export interface ApngAlignError {
  readonly ok: false
  readonly error: { readonly code: string; readonly message: string }
}
```

来源：`src/processor/apng-align-types.ts:64`

### `ApngAlignFrameInfo`

```ts
export interface ApngAlignFrameInfo {
  readonly index: number
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly durationMs: number
  readonly anchorX: number
  readonly anchorY: number
}
```

来源：`src/processor/apng-align-types.ts:30`

### `ApngAlignInput`

```ts
export interface ApngAlignInput {
  readonly source: ProcessorSource
  readonly options: ApngAlignOptions
}
```

来源：`src/processor/apng-align-types.ts:20`

### `ApngAlignMode`

```ts
export type ApngAlignMode = 'fixed-anchor' | 'preserve-motion'
```

APNG-D73-01：参考帧 + 固定锚点对齐（统一画布、非负 offset）。

来源：`src/processor/apng-align-types.ts:4`

### `ApngAlignOptions`

```ts
export interface ApngAlignOptions {
  readonly referenceFrame: number
  readonly anchor: 'top-left' | 'center'
  
  readonly mode?: ApngAlignMode
  
  readonly target?: ApngAlignTarget
}
```

来源：`src/processor/apng-align-types.ts:11`

### `ApngAlignPoint`

```ts
export interface ApngAlignPoint {
  readonly x: number
  readonly y: number
}
```

来源：`src/processor/apng-align-types.ts:41`

### `ApngAlignResult`

```ts
export type ApngAlignResult = ApngAlignSuccess | ApngAlignError
```

来源：`src/processor/apng-align-types.ts:69`

### `ApngAlignSuccess`

```ts
export interface ApngAlignSuccess {
  readonly ok: true
  readonly changed: boolean
  readonly blob: Blob
  readonly fromCanvas: ApngAlignCanvas
  readonly toCanvas: ApngAlignCanvas
  readonly referenceFrame: number
  readonly anchor: 'top-left' | 'center'
  readonly mode: ApngAlignMode
  readonly referenceAnchor: ApngAlignPoint
  readonly suggestedTarget: ApngAlignPoint
  readonly globalDelta: ApngAlignPoint
  readonly frameCount: number
  readonly totalDurationMs: number
  readonly loopCount: number
  readonly frames: readonly ApngAlignFrameInfo[]
}
```

来源：`src/processor/apng-align-types.ts:46`

### `ApngAlignTarget`

```ts
export interface ApngAlignTarget {
  readonly x: number
  readonly y: number
}
```

来源：`src/processor/apng-align-types.ts:6`

### `ApngCanvasSize`

```ts
export interface ApngCanvasSize {
  readonly width: number
  readonly height: number
}
```

来源：`src/processor/apng-frame-types.ts:22`

### `ApngDecodedFrame`

```ts
export interface ApngDecodedFrame {
  readonly index: number
  readonly durationMs: number
  readonly disposeOp: number
  readonly disposeOpName: string
  readonly blendOp: number
  readonly blendOpName: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly pngBase64: string
}
```

来源：`src/processor/apng-frame-types.ts:8`

### `ApngEncodeAddFrameInput`

```ts
export interface ApngEncodeAddFrameInput {
  readonly sessionId: number
  readonly pngBase64: string
  readonly durationMs: number
}
```

来源：`src/processor/apng-stream-types.ts:13`

### `ApngEncodeAddResult`

```ts
export type ApngEncodeAddResult = ApngEncodeAddSuccess | ApngStreamError
```

来源：`src/processor/apng-stream-types.ts:58`

### `ApngEncodeAddSuccess`

```ts
export interface ApngEncodeAddSuccess {
  readonly ok: true
  readonly added: number
  readonly frameCount: number
  readonly totalDurationMs: number
}
```

来源：`src/processor/apng-stream-types.ts:36`

### `ApngEncodeBeginInput`

```ts
export interface ApngEncodeBeginInput {
  readonly canvas: ApngEncodeCanvas
  readonly loopCount?: number
  readonly frameCount: number
}
```

来源：`src/processor/apng-stream-types.ts:7`

### `ApngEncodeBeginResult`

```ts
export type ApngEncodeBeginResult = ApngEncodeBeginSuccess | ApngStreamError
```

来源：`src/processor/apng-stream-types.ts:57`

### `ApngEncodeBeginSuccess`

```ts
export interface ApngEncodeBeginSuccess {
  readonly ok: true
  readonly sessionId: number
  readonly frameCount: number
  readonly canvas: ApngEncodeCanvas
  readonly loopCount: number
}
```

来源：`src/processor/apng-stream-types.ts:28`

### `ApngEncodeCancelResult`

```ts
export type ApngEncodeCancelResult = ApngEncodeCancelSuccess | ApngStreamError
```

来源：`src/processor/apng-stream-types.ts:60`

### `ApngEncodeCancelSuccess`

```ts
export interface ApngEncodeCancelSuccess {
  readonly ok: true
  readonly cancelled: boolean
}
```

来源：`src/processor/apng-stream-types.ts:52`

### `ApngEncodeCanvas`

```ts
export interface ApngEncodeCanvas {
  readonly width: number
  readonly height: number
}
```

VIDEO-01：帧序列 → APNG 编码。

来源：`src/processor/apng-encode-types.ts:2`

### `ApngEncodeError`

```ts
export interface ApngEncodeError {
  readonly ok: false
  readonly error: { readonly code: string; readonly message: string }
}
```

来源：`src/processor/apng-encode-types.ts:27`

### `ApngEncodeFinishResult`

```ts
export type ApngEncodeFinishResult = ApngEncodeFinishSuccess | ApngStreamError
```

来源：`src/processor/apng-stream-types.ts:59`

### `ApngEncodeFinishSuccess`

```ts
export interface ApngEncodeFinishSuccess {
  readonly ok: true
  readonly blob: Blob
  readonly frameCount: number
  readonly canvas: ApngEncodeCanvas
  readonly loopCount: number
  readonly totalDurationMs: number
}
```

来源：`src/processor/apng-stream-types.ts:43`

### `ApngEncodeFrame`

```ts
export interface ApngEncodeFrame {
  readonly pngBase64: string
  readonly durationMs: number
}
```

来源：`src/processor/apng-encode-types.ts:7`

### `ApngEncodeInput`

```ts
export interface ApngEncodeInput {
  readonly canvas: ApngEncodeCanvas
  readonly loopCount?: number
  readonly frames: readonly ApngEncodeFrame[]
}
```

来源：`src/processor/apng-encode-types.ts:12`

### `ApngEncodeResult`

```ts
export type ApngEncodeResult = ApngEncodeSuccess | ApngEncodeError
```

来源：`src/processor/apng-encode-types.ts:32`

### `ApngEncodeSessionInput`

```ts
export interface ApngEncodeSessionInput {
  readonly sessionId: number
}
```

来源：`src/processor/apng-stream-types.ts:19`

### `ApngEncodeSuccess`

```ts
export interface ApngEncodeSuccess {
  readonly ok: true
  readonly blob: Blob
  readonly frameCount: number
  readonly canvas: ApngEncodeCanvas
  readonly loopCount: number
  readonly totalDurationMs: number
}
```

来源：`src/processor/apng-encode-types.ts:18`

### `ApngExportCanvas`

```ts
export interface ApngExportCanvas {
  readonly width: number
  readonly height: number
}
```

来源：`src/processor/apng-export-types.ts:10`

### `ApngExportError`

```ts
export interface ApngExportError {
  readonly ok: false
  readonly error: { readonly code: string; readonly message: string }
}
```

来源：`src/processor/apng-export-types.ts:25`

### `ApngExportInput`

```ts
export interface ApngExportInput {
  readonly source: ProcessorSource
  
  readonly loopCount?: number
}
```

E6-APNG-04：APNG 导出（loop 参数）。

来源：`src/processor/apng-export-types.ts:4`

### `ApngExportResult`

```ts
export type ApngExportResult = ApngExportSuccess | ApngExportError
```

来源：`src/processor/apng-export-types.ts:30`

### `ApngExportSuccess`

```ts
export interface ApngExportSuccess {
  readonly ok: true
  readonly changed: boolean
  readonly blob: Blob
  readonly frameCount: number
  readonly canvas: ApngExportCanvas
  readonly loopCount: number
  readonly totalDurationMs: number
}
```

来源：`src/processor/apng-export-types.ts:15`

### `ApngFrame`

```ts
export interface ApngFrame {
  readonly index: number
  readonly sequenceNumber: number
  readonly width: number
  readonly height: number
  readonly xOffset: number
  readonly yOffset: number
  readonly delayNum: number
  readonly delayDen: number
  readonly delayMs: number
  readonly disposeOp: number
  readonly disposeOpName: string
  readonly blendOp: number
  readonly blendOpName: string
  readonly dataChunks: number
  readonly dataBytes: number
  readonly usesDefaultImage: boolean
}
```

来源：`src/processor/apng-types.ts:8`

### `ApngFramesError`

```ts
export interface ApngFramesError {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
  }
}
```

来源：`src/processor/apng-frame-types.ts:36`

### `ApngFramesInput`

```ts
export interface ApngFramesInput {
  readonly source: ProcessorSource
}
```

E6-APNG-02：Rust `apng_frames` 解码/合成结果。

来源：`src/processor/apng-frame-types.ts:4`

### `ApngFramesResult`

```ts
export type ApngFramesResult = ApngFramesSuccess | ApngFramesError
```

来源：`src/processor/apng-frame-types.ts:44`

### `ApngFramesSuccess`

```ts
export interface ApngFramesSuccess {
  readonly ok: true
  readonly animated: boolean
  readonly canvas: ApngCanvasSize
  readonly loopCount: number
  readonly totalDurationMs: number
  readonly frames: readonly ApngDecodedFrame[]
}
```

来源：`src/processor/apng-frame-types.ts:27`

### `ApngInfoError`

```ts
export interface ApngInfoError {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
  }
}
```

来源：`src/processor/apng-types.ts:38`

### `ApngInfoInput`

```ts
export interface ApngInfoInput {
  readonly source: ProcessorSource
}
```

E6-APNG-01：Rust `apng_info` 的结构化镜像（只读）。

来源：`src/processor/apng-types.ts:4`

### `ApngInfoResult`

```ts
export type ApngInfoResult = ApngInfoSuccess | ApngInfoError
```

来源：`src/processor/apng-types.ts:46`

### `ApngInfoSuccess`

```ts
export interface ApngInfoSuccess {
  readonly ok: true
  readonly animated: boolean
  readonly width: number
  readonly height: number
  readonly loopCount: number
  readonly numFrames: number
  readonly frames: readonly ApngFrame[]
  readonly diagnostics: readonly unknown[]
}
```

来源：`src/processor/apng-types.ts:27`

### `ApngStreamError`

```ts
export interface ApngStreamError {
  readonly ok: false
  readonly error: { readonly code: string; readonly message: string }
}
```

来源：`src/processor/apng-stream-types.ts:23`

### `ApngTrimCanvas`

```ts
export interface ApngTrimCanvas {
  readonly width: number
  readonly height: number
}
```

来源：`src/processor/apng-trim-types.ts:15`

### `ApngTrimError`

```ts
export interface ApngTrimError {
  readonly ok: false
  readonly error: { readonly code: string; readonly message: string }
}
```

来源：`src/processor/apng-trim-types.ts:41`

### `ApngTrimFrameInfo`

```ts
export interface ApngTrimFrameInfo {
  readonly index: number
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly durationMs: number
}
```

来源：`src/processor/apng-trim-types.ts:20`

### `ApngTrimInput`

```ts
export interface ApngTrimInput {
  readonly source: ProcessorSource
  readonly options: ApngTrimOptions
}
```

来源：`src/processor/apng-trim-types.ts:10`

### `ApngTrimOptions`

```ts
export interface ApngTrimOptions {
  readonly threshold: number
  readonly padding: number
  readonly anchor: 'top-left' | 'center'
}
```

E6-APNG-03：APNG 帧批量 Trim。

来源：`src/processor/apng-trim-types.ts:4`

### `ApngTrimResult`

```ts
export type ApngTrimResult = ApngTrimSuccess | ApngTrimError
```

来源：`src/processor/apng-trim-types.ts:46`

### `ApngTrimSuccess`

```ts
export interface ApngTrimSuccess {
  readonly ok: true
  readonly changed: boolean
  readonly blob: Blob
  readonly fromCanvas: ApngTrimCanvas
  readonly toCanvas: ApngTrimCanvas
  readonly frameCount: number
  readonly totalDurationMs: number
  readonly loopCount: number
  readonly frames: readonly ApngTrimFrameInfo[]
}
```

来源：`src/processor/apng-trim-types.ts:29`

### `AssetLineage`

```ts
export interface AssetLineage {
  sourceAssetId: string
  sourceRevision: string
  operation: string
  parameters?: Readonly<Record<string, unknown>>
}
```

来源：`src/core/contracts/asset-revision.ts:12`

### `AssetResolverOptions`

```ts
export interface AssetResolverOptions {
  resolveHostAsset?: (id: string) => Promise<Blob | undefined>
  resolveLocalAsset?: (key: string) => Promise<Blob | undefined>
  fetchExternalAsset?: (url: string) => Promise<Blob>
}
```

来源：`src/core/assets/asset-resolver.ts:10`

### `AssetResult`

```ts
export interface AssetResult {
  readonly assetId: string
  readonly blob: Blob
  readonly width: number
  readonly height: number
  readonly mimeType: string
  readonly sourceOperation?: string
  readonly metadata?: Readonly<Record<string, unknown>>
}
```

来源：`src/processor/types.ts:25`

### `AssetRevision`

```ts
export interface AssetRevision {
  id: string
  assetId: string
  sourceRevision?: string
  operation: string
  createdAt: string
  parameters?: Readonly<Record<string, unknown>>
}
```

来源：`src/core/contracts/asset-revision.ts:3`

### `AutomationOwner`

```ts
export type AutomationOwner = 'mcp' | 'multimodal' | 'human'
```

操作归属矩阵：哪些交给 MCP、哪些需要多模态、哪些必须人来做。

为什么要有这张表而不是写在文档里：
文档里的边界会腐烂——新加一个 MCP 工具时没人会回去改一段散文。
放在代码里，配一条「每个 MCP 工具都必须在此登记」的测试，
边界就变成可校验的事实，而不是某次会议的结论。

判定标准（按顺序问，命中即归类）：
1. 输入能否**完整**用结构化参数描述？结果正确性能否程序判定？→ mcp
2. 是否需要「看着图决定做什么」？→ multimodal
3. 是否依赖连续手势、亚像素精度或实时反馈？→ human

注意「创建」与「绘制」是两件事：
矩形可以被 MCP 以参数创建（mcp:editor_add_layer），
但「用鼠标拖一个矩形出来」是人的动作（ui:rectangle）。
两者都成立，不矛盾，所以矩阵里分成不同条目。

来源：`src/core/capabilities/operation-matrix.ts:20`

### `BackgroundLayer`

```ts
export interface BackgroundLayer extends BaseLayer {
  type: 'background'
  fill: Paint
}
```

来源：`src/core/document/types.ts:148`

### `BaseLayer`

```ts
export interface BaseLayer {
  id: string
  type: EditorLayerType
  name: string
  parentId: string | null
  visible: boolean
  locked: boolean
  opacity: number
  blendMode: BlendMode
  size: LayerSize
  transform: Transform
  mask?: LayerMask
  clipping?: ClippingMask
  adjustments?: AdjustmentDefinition[]
}
```

来源：`src/core/document/types.ts:83`

### `BeginInteractionSessionOptions`

```ts
export interface BeginInteractionSessionOptions {
  id: string
  label: string
  mode?: InteractionMode
  nodeIds?: readonly string[]
  startedAt?: number
}
```

来源：`src/core/interaction/interaction-session.ts:14`

### `BlendMode`

```ts
export type BlendMode = (typeof BLEND_MODES)[number]
```

来源：`src/core/document/blend-modes.ts:27`

### `BrushInput`

```ts
export interface BrushInput {
  readonly source: ProcessorSource
  readonly originalSource?: ProcessorSource
  readonly strokes: readonly BrushStroke[]
  readonly mode: 'paint' | 'erase' | 'restore' | 'refine'
}
```

来源：`src/processor/types.ts:153`

### `CanvasDefinition`

```ts
export interface CanvasDefinition {
  width: number
  height: number
  background: Paint
}
```

来源：`src/core/document/types.ts:12`

### `CanvasSize`

```ts
export interface CanvasSize {
  width: number
  height: number
}
```

来源：`src/engine/types.ts:29`

### `ClassifiedProcessorError`

```ts
export interface ClassifiedProcessorError {
  
  readonly code: ProcessorErrorCode
  
  readonly params?: Readonly<Record<string, string>>
  
  readonly detail: string
}
```

来源：`src/processor/error-codes.ts:56`

### `ClippingMask`

```ts
export interface ClippingMask {
  enabled: boolean
  baseLayerId?: string
}
```

来源：`src/core/document/mask-types.ts:427`

### `Command`

```ts
export interface Command {
  readonly id: string
  readonly label: string
  
  readonly mergeKey?: string
  execute(context: CommandContext): Promise<void>
  undo?(context: CommandContext): Promise<void>
}
```

来源：`src/core/commands/types.ts:10`

### `CommandContext`

```ts
export interface CommandContext {
  getDocument(): EditorDocument
  applyPatches(patches: readonly DocumentPatch[]): Promise<void>
}
```

来源：`src/core/commands/types.ts:5`

### `CommittedTransaction`

```ts
export type CommittedTransaction = HistoryTransaction
```

来源：`src/core/transaction/types.ts:30`

### `CoreEditorPlugin`

```ts
export interface CoreEditorPlugin {
  id: string
  version: string
  requires?: readonly PluginDependency[]
  setup(
    context: PluginSetupContext,
  ): void | PluginCleanup | Promise<void | PluginCleanup>
}
```

来源：`src/core/plugins/types.ts:16`

### `CreateEmptyDocumentInput`

```ts
export interface CreateEmptyDocumentInput {
  id: string
  name: string
  width: number
  height: number
  background?: string
  now?: string
}
```

来源：`src/core/document/types.ts:220`

### `CreateImageDocumentInput`

```ts
export interface CreateImageDocumentInput {
  
  readonly name: string
  
  readonly data: string
  readonly mimeType: string
  readonly width: number
  readonly height: number
  
  readonly id?: string
  
  readonly background?: string
}
```

由一张图片建立一份单图层文档。

宿主"打开图片"和编辑器内置的图片工具做的是同一件事：建资产、建图层、铺满画布。
这份结构一旦在两个地方各写一遍，字段就会漂移（少一个 `blendMode`、`pivot` 写法不同），
所以只在编辑器里定义一次。

来源：`src/core/document/create-image-document.ts:12`

### `CreateLocalWarpDefinitionInput`

```ts
export interface CreateLocalWarpDefinitionInput {
  readonly sourceAssetId: string
  readonly sourceRevision: string
  readonly documentId: string
  readonly layerId?: string
  readonly selectionRevision?: string
  readonly space: LocalWarpSpace
  readonly bounds: LocalWarpRect
  readonly columns: number
  readonly rows: number
  readonly controlPoints: readonly LocalWarpControlPointInput[]
  readonly interpolation?: LocalWarpInterpolation
  readonly edgeMode?: LocalWarpEdgeMode
  readonly influence?: LocalWarpInfluence
  readonly previewQuality?: LocalWarpQuality
  readonly renderQuality?: LocalWarpQuality
  readonly maskAssetId?: string
  readonly selectionDefinition?: unknown
  readonly baseRevision: string
  readonly warpRevision?: number
  readonly algorithmVersion?: number
  readonly capabilities?: { readonly required?: readonly string[]; readonly optional?: readonly string[] }
}
```

来源：`src/core/warp/definition.ts:58`

### `CutoutInput`

```ts
export interface CutoutInput {
  readonly source: ProcessorSource
  readonly parameters?: Readonly<Record<string, unknown>>
}
```

来源：`src/processor/types.ts:170`

### `DataAssetSource`

```ts
export interface DataAssetSource {
  kind: 'data'
  data: string
}
```

来源：`src/core/document/types.ts:167`

### `DepthKind`

```ts
export type DepthKind = 'relative' | 'metric'
```

深度的语义：相对还是带单位。

来源：`src/core/texture/spatial.ts:29`

### `DepthUnit`

```ts
export type DepthUnit = 'm' | 'cm' | 'mm'
```

度量深度的单位。`relative` 时忽略。

来源：`src/core/texture/spatial.ts:32`

### `DesignActionCandidate`

```ts
export interface DesignActionCandidate {
  readonly kind: string
  
  readonly label: string
  
  readonly description: string
  expand(context: DesignActionContext): readonly DocumentPatch[]
}
```

一个可执行的候选。

注意 `expand` 必须是**纯函数**：同样的上下文展开同样的补丁。
否则「预览后确认」与「直接应用」会出现不一致，而这正是我们要消除的那类问题。

来源：`src/core/actions/types.ts:39`

### `DesignActionContext`

```ts
export interface DesignActionContext {
  readonly document: EditorDocument
  
  readonly selection: readonly string[]
  
  readonly referenceLayerId?: string
}
```

来源：`src/core/actions/types.ts:18`

### `DesignActionDefinition`

```ts
export interface DesignActionDefinition {
  readonly kind: string
  
  readonly label: string
  
  matches(context: DesignActionContext): boolean
  candidates(context: DesignActionContext): readonly DesignActionCandidate[]
}
```

一个动作族（例如 align-to-canvas 下有 6 个候选）。

来源：`src/core/actions/types.ts:49`

### `DocumentAsset`

```ts
export interface DocumentAsset {
  id: string
  kind: 'image' | 'font'
  mimeType: string
  source: HostAssetSource | DataAssetSource | ExternalAssetSource | LocalAssetSource
  width?: number
  height?: number
  checksum?: string
  revision?: {
    id: string
    sourceRevision?: string
    operation: string
  }
}
```

来源：`src/core/document/types.ts:187`

### `DocumentMetadata`

```ts
export interface DocumentMetadata {
  name: string
  createdAt: string
  updatedAt: string
  
  revision?: number
}
```

来源：`src/core/document/types.ts:4`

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

### `DownconvertOptions`

```ts
export interface DownconvertOptions {
  readonly toneMap?: DownconvertToneMap
  
  readonly exposure?: number
}
```

来源：`src/core/color/downconvert.ts:20`

### `DownconvertRecord`

```ts
export interface DownconvertRecord {
  readonly sourceBitDepth: 16
  readonly targetBitDepth: 8
  readonly mode: 'quantize' | 'tonemap'
  readonly toneMap: DownconvertToneMap
  readonly exposure: number
}
```

来源：`src/core/color/downconvert.ts:26`

### `DownconvertResult`

```ts
export interface DownconvertResult {
  readonly width: number
  readonly height: number
  readonly rgba8: Uint8ClampedArray
  readonly record: DownconvertRecord
}
```

来源：`src/core/color/downconvert.ts:34`

### `DownconvertToneMap`

```ts
export type DownconvertToneMap = 'none' | 'reinhard'
```

来源：`src/core/color/downconvert.ts:18`

### `EditorCommand`

```ts
export type EditorCommand =
  | {
      kind: 'createShape'
      layerId: string
      shape: 'rectangle' | 'ellipse' | 'polygon' | 'path'
      properties: Record<string, unknown>
    }
  | {
      kind: 'moveLayer'
      layerId: string
      x: number
      y: number
    }
  | {
      kind: 'setStyle'
      layerId: string
      changes: Record<string, unknown>
    }
  | {
      kind: 'createMask'
      targetLayerId: string
      mask: {
        kind: 'raster' | 'vector'
        assetId?: string
        sourceLayerId?: string
        inverted?: boolean
        enabled?: boolean
      }
    }
  | {
      kind: 'groupLayers'
      layerIds: readonly string[]
    }
  | { kind: 'undo' }

```

来源：`src/core/commands/photocraft-command-map.ts:1`

### `EditorDocument`

```ts
export interface EditorDocument {
  schemaVersion: 1
  id: string
  metadata: DocumentMetadata
  canvas: CanvasDefinition
  rootLayerIds: string[]
  layers: Record<string, EditorLayer>
  assets: Record<string, DocumentAsset>
  guides: GuideDefinition[]
  extensionData?: Record<string, unknown>
}
```

来源：`src/core/document/types.ts:208`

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

### `EditorLayer`

```ts
export type EditorLayer =
  | ImageLayer
  | TextLayer
  | ShapeLayer
  | GroupLayer
  | BackgroundLayer
```

来源：`src/core/document/types.ts:153`

### `EditorLayerType`

```ts
export type EditorLayerType = EditorLayer['type']
```

来源：`src/core/document/types.ts:160`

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

### `EffectiveMaskResult`

```ts
export interface EffectiveMaskResult {
  value: number
  sourceValue: number
}
```

来源：`src/core/contracts/pixel-contract.ts:28`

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

### `ExifData`

```ts
export interface ExifData {
  readonly byteOrder: string
  readonly ifd0: readonly ExifField[]
  readonly exif: readonly ExifField[]
  readonly gps: readonly ExifField[]
}
```

来源：`src/processor/image-metadata-types.ts:29`

### `ExifField`

```ts
export interface ExifField {
  readonly tag: number
  readonly tagHex: string
  readonly name: string
  readonly fieldType: number
  readonly typeName: string
  readonly count: number
  readonly value: unknown
  readonly formatted: string
  readonly pointer?: 'exif' | 'gps' | 'interop'
}
```

来源：`src/processor/image-metadata-types.ts:17`

### `ExportInput`

```ts
export interface ExportInput {
  readonly source: ProcessorSource
  readonly format: 'image/png' | 'image/jpeg' | 'image/webp'
  readonly quality?: number
}
```

来源：`src/processor/types.ts:211`

### `ExportOptions`

```ts
export interface ExportOptions {
  format: 'image/png' | 'image/jpeg' | 'image/webp'
  quality?: number
  multiplier?: number
}
```

来源：`src/engine/types.ts:42`

### `ExtensionContribution`

```ts
export interface ExtensionContribution {
  id: string
}
```

来源：`src/core/registry/extension-registry.ts:3`

### `ExternalAssetSource`

```ts
export interface ExternalAssetSource {
  kind: 'external'
  url: string
}
```

来源：`src/core/document/types.ts:172`

### `FilterInput`

```ts
export interface FilterInput {
  readonly source: ProcessorSource
  readonly filter: string
  readonly parameters?: Readonly<Record<string, unknown>>
}
```

来源：`src/processor/types.ts:42`

### `GroupLayer`

```ts
export interface GroupLayer extends BaseLayer {
  type: 'group'
  childIds: string[]
}
```

来源：`src/core/document/types.ts:143`

### `GuideDefinition`

```ts
export interface GuideDefinition {
  id: string
  orientation: 'horizontal' | 'vertical'
  position: number
}
```

来源：`src/core/document/types.ts:202`

### `GuidedMattingInput`

```ts
export interface GuidedMattingInput {
  readonly source: ProcessorSource
  readonly mask?: ProcessorSource
  readonly roi: GuidedMattingRoi
  readonly prompts: readonly GuidedMattingPrompt[]
  readonly mode?: 'trimap' | 'matte'
  
  readonly unknownBandRadius?: number
}
```

来源：`src/processor/types.ts:201`

### `GuidedMattingPrompt`

```ts
export type GuidedMattingPrompt =
  | { readonly kind: 'foreground' | 'background'; readonly geometry: { readonly kind: 'point'; readonly x: number; readonly y: number } }
  | { readonly kind: 'foreground' | 'background'; readonly geometry: { readonly kind: 'stroke'; readonly points: readonly { readonly x: number; readonly y: number }[] } }
  | { readonly kind: 'foreground' | 'background'; readonly geometry: { readonly kind: 'rect'; readonly x: number; readonly y: number; readonly width: number; readonly height: number } }
```

来源：`src/processor/types.ts:196`

### `GuidedMattingRoi`

```ts
export interface GuidedMattingRoi {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}
```

来源：`src/processor/types.ts:189`

### `HistoryEntrySummary`

```ts
export interface HistoryEntrySummary {
  readonly label: string
  readonly id: string
  readonly kind: HistoryTransactionKind
  readonly source: HistoryTransactionSource
  readonly affectedLayerIds: readonly string[]
  
  readonly mergeCount: number
}
```

History entry 的只读摘要。

面板、Agent Bridge 与 History Panel 都只读这个摘要，拿不到补丁本体——
补丁是撤销/重放的实现细节，暴露出去只会让调用方写出「猜补丁」的代码。

来源：`src/core/commands/types.ts:30`

### `HistoryManagerOptions`

```ts
export interface HistoryManagerOptions {
  
  now?: () => number
  mergeWindowMs?: number
}
```

来源：`src/core/history/history-manager.ts:22`

### `HistoryRecordOptions`

```ts
export interface HistoryRecordOptions {
  
  mergeKey?: string
}
```

来源：`src/core/history/history-manager.ts:28`

### `HistoryScopeDescriptor`

```ts
export interface HistoryScopeDescriptor {
  scopeId: string
  kind: HistoryScopeKind
  documentId: string
  parentScopeId?: string
  targetLayerId?: string
  targetMaskId?: string
  baseRevision: string
}
```

来源：`src/core/contracts/history-scope.ts:14`

### `HistoryScopeKind`

```ts
export type HistoryScopeKind = 'document' | 'mask' | 'texture' | 'animation' | 'warp'
```

子 History 的作用域种类。

`warp`（WARP-02）：局部网格变形草稿的独立作用域。进入 Warp 后拖拽控制点只改草稿，
不逐帧写入主 History；确认时在主 History 记一笔可重放事务，取消则整体丢弃草稿。
该成员目前没有独立的行为分支（HistoryScopeManager 对 kind 不做区分），
只用于让 Warp 子会话在描述符层面与其他子作用域区分开。

来源：`src/core/contracts/history-scope.ts:12`

### `HistoryState`

```ts
export interface HistoryState {
  readonly canUndo: boolean
  readonly canRedo: boolean
  
  readonly entries: readonly HistoryEntrySummary[]
  
  readonly currentIndex: number
}
```

来源：`src/core/commands/types.ts:40`

### `HistoryTransaction`

```ts
export interface HistoryTransaction {
  id: string
  kind: HistoryTransactionKind
  source: HistoryTransactionSource
  baseRevision: number
  committedRevision?: number
  label: string
  forwardPatches: readonly DocumentPatch[]
  reversePatches: readonly DocumentPatch[]
  affectedLayerIds: readonly string[]
  
  mergeKey?: string
  
  committedAt?: number
  
  mergeCount?: number
  children?: readonly HistoryTransaction[]
}
```

来源：`src/core/history/history-types.ts:12`

### `HistoryTransactionKind`

```ts
export type HistoryTransactionKind =
  | 'interaction'
  | 'command'
  | 'workflow'
  | 'ai-result'
  | 'import'
```

来源：`src/core/history/history-types.ts:3`

### `HistoryTransactionSource`

```ts
export type HistoryTransactionSource = 'user' | 'editor-agent' | 'system'
```

来源：`src/core/history/history-types.ts:10`

### `HitTestResult`

```ts
export interface HitTestResult {
  layerId: string
  point: Point
}
```

来源：`src/engine/types.ts:34`

### `HostAssetSource`

```ts
export interface HostAssetSource {
  kind: 'host'
  id: string
}
```

来源：`src/core/document/types.ts:162`

### `ImageChannel`

```ts
export type ImageChannel = 'red' | 'green' | 'blue' | 'alpha'
```

来源：`src/processor/types.ts:48`

### `ImageLayer`

```ts
export interface ImageLayer extends BaseLayer {
  type: 'image'
  assetId: string
}
```

来源：`src/core/document/types.ts:99`

### `ImageMetadataDiagnostic`

```ts
export interface ImageMetadataDiagnostic {
  readonly code: string
  readonly severity: 'info' | 'warning' | 'error'
  readonly message: string
  readonly ifd?: string
  readonly chunk?: string
}
```

来源：`src/processor/image-metadata-types.ts:9`

### `ImageMetadataError`

```ts
export interface ImageMetadataError {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
    readonly chunk?: string
  }
}
```

来源：`src/processor/image-metadata-types.ts:57`

### `ImageMetadataInput`

```ts
export interface ImageMetadataInput {
  readonly source: ProcessorSource
}
```

E5-METADATA-02：Rust `image_metadata` 统一结构（PNG / JPEG + Exif/TIFF）。

来源：`src/processor/image-metadata-types.ts:5`

### `ImageMetadataResult`

```ts
export type ImageMetadataResult = ImageMetadataSuccess | ImageMetadataError
```

来源：`src/processor/image-metadata-types.ts:66`

### `ImageMetadataSuccess`

```ts
export interface ImageMetadataSuccess {
  readonly ok: true
  readonly format: 'png' | 'jpeg'
  readonly width: number
  readonly height: number
  readonly chunks?: readonly PngMetadataChunk[]
  readonly png?: PngMetadataSuccess
  readonly jpegSegments?: readonly JpegSegment[]
  readonly exif?: ExifData
  readonly crcValid?: boolean
  readonly diagnostics: readonly ImageMetadataDiagnostic[]
}
```

来源：`src/processor/image-metadata-types.ts:44`

### `ImageProcessor`

```ts
export interface ImageProcessor {
  readonly version: string
  readonly capabilities: ReadonlySet<ProcessorCapability>
  initialize(): Promise<void>
  
  packProject?(requestJson: string): Promise<Uint8Array>
  
  unpackProject?(bytes: Uint8Array): Promise<string>
  rasterize(input: RasterizeInput): Promise<AssetResult>
  applyFilter(input: FilterInput): Promise<AssetResult>
  previewChannel(input: ChannelInput): Promise<AssetResult>
  applyMask(input: MaskInput): Promise<AssetResult>
  combineMasks(input: MaskCombineInput): Promise<AssetResult>
  refineMask(input: MaskRefinementInput): Promise<AssetResult>
  
  blurMask?(input: MaskBlurInput): Promise<AssetResult>
  
  sharpenMask?(input: MaskSharpenInput): Promise<AssetResult>
  
  localWarp?(input: LocalWarpInput): Promise<AssetResult>
  /**

```

来源：`src/processor/image-processor.ts:68`

### `InteractionMode`

```ts
export type InteractionMode = 'move' | 'resize' | 'rotate' | 'skew' | 'workflow'
```

来源：`src/core/interaction/interaction-session.ts:3`

### `InteractionSession`

```ts
export interface InteractionSession {
  id: string
  label: string
  mode?: InteractionMode
  nodeIds: readonly string[]
  startedAt: number
  latestPatches: readonly DocumentPatch[]
}
```

来源：`src/core/interaction/interaction-session.ts:5`

### `JobScopeCanceller`

```ts
export interface JobScopeCanceller {
  cancelScope(scopeId: string, reason?: string): void
}
```

只取消某一个作业作用域的最小结构类型。

来源：`src/core/contracts/editor-session-scope.ts:16`

### `JpegSegment`

```ts
export interface JpegSegment {
  readonly marker: string
  readonly code: string
  readonly offset: number
  readonly length: number
  readonly description?: string
}
```

来源：`src/processor/image-metadata-types.ts:36`

### `LayerMask`

```ts
export interface LayerMask {
  id: string
  assetId?: string
  
  originalAssetId?: string
  sourceLayerId?: string
  inverted: boolean
  mode?: 'alpha' | 'luminance'
  
  strength?: number
  linked?: boolean
  enabled?: boolean
  origin?: MaskOrigin
  revision?: MaskRevision
  refinement?: MaskRefinement
}
```

来源：`src/core/document/mask-types.ts:15`

### `LayerSize`

```ts
export interface LayerSize {
  width: number
  height: number
}
```

来源：`src/core/document/types.ts:23`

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

### `LegacyCanvas`

```ts
export interface LegacyCanvas {
  width: number
  height: number
  main: {
    objects: LegacyObject[]
  }
  background: LegacyRecord | null
  backgroundColor: string | null
  raw: LegacyRecord
}
```

来源：`src/core/legacy/types.ts:9`

### `LegacyImportOptions`

```ts
export interface LegacyImportOptions {
  documentId: string
  name: string
  now?: string
}
```

来源：`src/core/legacy/types.ts:29`

### `LegacyImportResult`

```ts
export type LegacyImportResult =
  | {
    ok: true
    document: import('../document/types.js').EditorDocument
    warnings: LegacyImportWarning[]
  }
  | { ok: false; errors: LegacyParseError[] }
```

来源：`src/core/legacy/types.ts:46`

### `LegacyImportWarning`

```ts
export interface LegacyImportWarning {
  code:
    | 'unsupported-object'
    | 'missing-image-source'
    | 'duplicate-layer-id'
    | 'invalid-background'
  path: string
  message: string
  objectId?: string
}
```

来源：`src/core/legacy/types.ts:35`

### `LegacyObject`

```ts
export interface LegacyObject {
  type: string
  normalizedType: string
  raw: LegacyRecord
}
```

来源：`src/core/legacy/types.ts:3`

### `LegacyParseError`

```ts
export interface LegacyParseError {
  path: string
  message: string
}
```

来源：`src/core/legacy/types.ts:20`

### `LegacyParseResult`

```ts
export type LegacyParseResult =
  | { ok: true; value: LegacyCanvas }
  | { ok: false; errors: LegacyParseError[] }
```

来源：`src/core/legacy/types.ts:25`

### `LegacyRecord`

```ts
export type LegacyRecord = Readonly<Record<string, unknown>>
```

来源：`src/core/legacy/types.ts:1`

### `LinearGradientPaint`

```ts
export interface LinearGradientPaint {
  kind: 'linear-gradient'
  angle: number
  stops: PaintStop[]
}
```

来源：`src/core/document/types.ts:43`

### `LiquifyInput`

```ts
export interface LiquifyInput {
  readonly source: ProcessorSource
  readonly parameters: Readonly<Record<string, unknown>>
}
```

来源：`src/processor/types.ts:148`

### `LocalWarpAffectedArea`

```ts
export interface LocalWarpAffectedArea {
  readonly space: LocalWarpSpace
  
  readonly sourceBounds: LocalWarpRect
  
  readonly targetBounds: LocalWarpRect
  
  readonly bounds: LocalWarpRect
  
  readonly exceedsSource: boolean
}
```

受影响区域：源 bounds ∪ 目标 bounds。

来源：`src/core/warp/types.ts:297`

### `LocalWarpCapabilities`

```ts
export interface LocalWarpCapabilities {
  
  readonly required: readonly string[]
  
  readonly optional: readonly string[]
}
```

能力标识：声明生成该定义的一方支持哪些可选字段。

消费方必须**只依赖自己认识的能力**；遇到未知可选能力可以降级（例如忽略 `weight`），
但遇到未知**必需**能力必须整份拒绝（fail closed）。

来源：`src/core/warp/types.ts:150`

### `LocalWarpCellCorners`

```ts
export interface LocalWarpCellCorners {
  readonly cellIndex: number
  readonly column: number
  readonly row: number
  readonly topLeft: number
  readonly topRight: number
  readonly bottomRight: number
  readonly bottomLeft: number
}
```

单个双线性单元的四角顶点下标（左上 → 右上 → 右下 → 左下）。

来源：`src/core/warp/grid.ts:48`

### `LocalWarpControlPoint`

```ts
export interface LocalWarpControlPoint {
  readonly id: string
  readonly column: number
  readonly row: number
  readonly source: LocalWarpPoint
  readonly position: LocalWarpPoint
  readonly pinned?: boolean
  readonly locked?: boolean
  readonly weight?: number
}
```

单个控制点。

- `id`：稳定 ID（跨拖拽/撤销/Agent 候选保持一致，Processor 用它做对拍与 diff）；
- `column` / `row`：在规则网格中的下标（0 起），必须落在 `[0, columns-1] × [0, rows-1]`；
- `source`：控制点的**源坐标**（静止状态下的网格节点位置，由 `bounds` + 拓扑推导，可被显式覆盖）；
- `position`：控制点的**当前坐标**（用户拖拽后）；
- `pinned`：钉住，交互层禁止拖拽（Processor 不关心，仍按 `position` 计算）；
- `locked`：锁定源坐标，只有形成网格的边界点允许锁定（交互层约束）；
- `weight`：影响权重 `[0, 1]`，第一版 `bilinear-grid` 忽略该字段，仅为 MLS/TPS 预留。

来源：`src/core/warp/types.ts:120`

### `LocalWarpControlPointIndex`

```ts
export interface LocalWarpControlPointIndex {
  readonly byId: ReadonlyMap<string, LocalWarpControlPoint>
  readonly bySlot: ReadonlyMap<string, LocalWarpControlPoint>
  readonly duplicateIds: readonly string[]
}
```

控制点 ID 索引，供 UI 与 Processor 做 O(1) 查找。

重复 ID 视为契约违规（定义在校验阶段已被拒绝）；这里**保留第一个**并记录冲突，
不在读取时抛异常，避免把数据错误升级成运行时崩溃。

来源：`src/core/warp/grid.ts:186`

### `LocalWarpControlPointInput`

```ts
export interface LocalWarpControlPointInput {
  readonly id: string
  readonly column: number
  readonly row: number
  readonly source: LocalWarpPoint
  readonly position?: LocalWarpPoint
  readonly pinned?: boolean
  readonly locked?: boolean
  readonly weight?: number
}
```

创建控制点时的输入：`id` 必填，`column`/`row` 必填，源/当前坐标可省略（省略 = 重合于网格节点）。

来源：`src/core/warp/definition.ts:47`

### `LocalWarpCoordinateSpace`

```ts
export type LocalWarpCoordinateSpace = LocalWarpSpace
```

两个点/矩形使用的坐标空间。

来源：`src/core/warp/types.ts:51`

### `LocalWarpDefinition`

```ts
export interface LocalWarpDefinition {
  
  readonly sourceAssetId: string
  
  readonly sourceRevision: string
  
  readonly documentId: string
  
  readonly layerId?: string
  
  readonly selectionRevision?: string
  
  readonly space: LocalWarpSpace
  
  readonly bounds: LocalWarpRect
  
  readonly columns: number
  
  readonly rows: number
  
  readonly controlPoints: readonly LocalWarpControlPoint[]
  
  readonly interpolation: LocalWarpInterpolation
  
  readonly edgeMode: LocalWarpEdgeMode
  
  readonly influence: LocalWarpInfluence
  
  readonly previewQuality: LocalWarpQuality
  
  readonly renderQuality: LocalWarpQuality
  
  readonly maskAssetId?: string
  /**

```

Local Warp 的完整数据契约。

不可变值：所有修改都产生新对象（与 `ScopedDraftHistory` 的快照语义一致），
不做原地修改。

来源：`src/core/warp/types.ts:178`

### `LocalWarpEdgeMode`

```ts
export type LocalWarpEdgeMode = 'clamp' | 'transparent'
```

网格边界模式：控制点被拖到 `bounds` 外时如何取源像素。

来源：`src/core/warp/types.ts:86`

### `LocalWarpError`

```ts
export interface LocalWarpError {
  readonly code: LocalWarpErrorCode
  
  readonly path: string
  
  readonly message: string
}
```

单条结构化校验错误。

来源：`src/core/warp/types.ts:251`

### `LocalWarpErrorCode`

```ts
export type LocalWarpErrorCode =
  | 'missing-field'
  | 'invalid-type'
  | 'invalid-number'
  | 'bounds-outside-source'
  | 'grid-too-small'
  | 'grid-too-large'
  | 'invalid-topology'
  | 'duplicate-control-point-id'
  | 'control-point-out-of-grid'
  | 'control-point-missing'
  | 'control-point-outside-source'
  | 'unsupported-interpolation'
  | 'unsupported-capability'
  | 'invalid-quality'
  | 'invalid-edge-mode'
  | 'invalid-influence'
  | 'selection-required'
  | 'invalid-revision'
```

校验错误码（结构化，不抛裸字符串）。

来源：`src/core/warp/types.ts:230`

### `LocalWarpFreshnessVerdict`

```ts
export type LocalWarpFreshnessVerdict =
  | { readonly current: true }
  | { readonly current: false; readonly reason: LocalWarpStaleReason }
```

新鲜度判定结果：`current: true` 时可提交；否则 `reason` 给出首个过期原因。

来源：`src/core/warp/revision.ts:38`

### `LocalWarpGridIndexLayout`

```ts
export interface LocalWarpGridIndexLayout {
  readonly columns: number
  readonly rows: number
  readonly columnSegments: number
  readonly rowSegments: number
  readonly vertexCount: number
  readonly cellCount: number
  
  readonly vertexRange: LocalWarpIndexRange
}
```

规则网格索引布局（行优先），冻结给 Processor 与 Canvas 共同使用：

- `nodeIndex(column, row) = row * columns + column`；
- 顶点数组长度 `columns * rows`；
- 列 `c` 的双线性单元从 `c` 到 `c + 1`，共 `columns - 1` 段；行同理；
- 每个单元格 `(c, r)` 的四个角点按 **左上 → 右上 → 右下 → 左下**（顺时针、屏幕坐标 y 向下）
  排列，与 WebGL `TRIANGLE_STRIP` / Rust 侧四角索引一致。

来源：`src/core/warp/grid.ts:36`

### `LocalWarpGridNode`

```ts
export interface LocalWarpGridNode {
  
  readonly id: string
  readonly column: number
  readonly row: number
  
  readonly source: LocalWarpPoint
}
```

单个网格节点（拓扑推导结果）。

来源：`src/core/warp/types.ts:265`

### `LocalWarpGridResult`

```ts
export type LocalWarpGridResult<T> = T | undefined
```

网格非法（列/行不是 ≥ 2 的整数）时的返回类型。

来源：`src/core/warp/grid.ts:59`

### `LocalWarpGridTopology`

```ts
export interface LocalWarpGridTopology {
  readonly space: LocalWarpSpace
  readonly bounds: LocalWarpRect
  readonly columns: number
  readonly rows: number
  
  readonly columnSegments: number
  
  readonly rowSegments: number
  
  readonly cellWidth: number
  
  readonly cellHeight: number
  
  readonly nodes: readonly LocalWarpGridNode[]
}
```

网格拓扑推导结果（columns × rows，行优先）。

来源：`src/core/warp/types.ts:279`

### `LocalWarpIndexRange`

```ts
export interface LocalWarpIndexRange {
  readonly offset: number
  readonly length: number
}
```

连续编号的网格下标（`{ offset, length }`），用于 Processor 的顶点/分割线数组布局。

来源：`src/core/warp/grid.ts:22`

### `LocalWarpInfluence`

```ts
export type LocalWarpInfluence = 'mask' | 'warp-bounds'
```

受影响区域边界语义：
- `mask`：只在 Mask/Selection 覆盖度内的像素受影响，覆盖度外逐像素保持不变；
- `warp-bounds`：`bounds` 外保持原样，`bounds` 内全部按网格重采样（仍需与 Mask 求交）。

来源：`src/core/warp/types.ts:93`

### `LocalWarpInput`

```ts
export interface LocalWarpInput {
  readonly source: ProcessorSource
  
  readonly mask?: ProcessorSource
  readonly grid: LocalWarpProcessorGrid
  
  readonly boundaryMode?: 'clamp'
}
```

来源：`src/processor/local-warp-types.ts:28`

### `LocalWarpInterpolation`

```ts
export type LocalWarpInterpolation = 'bilinear-grid' | 'mls-affine' | 'thin-plate-spline'
```

插值算法标识。

第一版**只实现** `bilinear-grid`（规则网格双线性 / 分片仿射，可复现、Native/WASM 同几何）。
`mls-affine` / `thin-plate-spline` 为预留扩展位：类型上可表达，但 WARP-01 的校验会以
`unsupported-interpolation` 拒绝，Processor 也不得实现。新增算法必须提升
`WARP_ALGORITHM_VERSION` 并同步 Native/WASM fixtures。

来源：`src/core/warp/types.ts:61`

### `LocalWarpPoint`

```ts
export interface LocalWarpPoint {
  readonly x: number
  readonly y: number
}
```

点，语义随 `space` 变化。

来源：`src/core/warp/types.ts:104`

### `LocalWarpProcessorGrid`

```ts
export interface LocalWarpProcessorGrid {
  readonly columns: number
  readonly rows: number
  readonly points: readonly LocalWarpProcessorPoint[]
}
```

规则网格几何（与 Rust `local_warp::WarpGrid` 的 JSON 字段一一对应）。

来源：`src/processor/local-warp-types.ts:22`

### `LocalWarpProcessorPoint`

```ts
export interface LocalWarpProcessorPoint {
  readonly column: number
  readonly row: number
  readonly sourceX: number
  readonly sourceY: number
  readonly currentX: number
  readonly currentY: number
}
```

单个网格控制点：源坐标 + 当前（拖拽后）坐标，均为源资产像素坐标。

来源：`src/processor/local-warp-types.ts:12`

### `LocalWarpQuality`

```ts
export type LocalWarpQuality = 'draft' | 'standard' | 'high'
```

质量档位：**只影响计算质量，不改变几何结果**。
- `draft`：Canvas 实时预览（低分辨率/快速采样）；
- `standard`：常规渲染；
- `high`：导出与 Agent 接受后的正式资产。

来源：`src/core/warp/types.ts:80`

### `LocalWarpRect`

```ts
export interface LocalWarpRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}
```

矩形，语义随 `space` 变化（源资产像素或文档像素）。

来源：`src/core/warp/types.ts:96`

### `LocalWarpRevisionRef`

```ts
export interface LocalWarpRevisionRef {
  readonly documentId: string
  readonly layerId?: string
  readonly sourceAssetId: string
  readonly sourceRevision: string
  readonly selectionRevision?: string
}
```

文档 revision 引用：用于拒绝过期结果（stale result）。

只比较字段，不做任何 I/O；语义与 `checkSelectionResultFreshness` 一致。

来源：`src/core/warp/types.ts:136`

### `LocalWarpSpace`

```ts
export type LocalWarpSpace = 'layer' | 'document-selection'
```

网格坐标空间。
- `layer`：源资产像素坐标（推荐，与图层 Transform 解耦）；
- `document-selection`：文档像素坐标，必须与 Selection/Mask revision 绑定。

来源：`src/core/warp/types.ts:48`

### `LocalWarpStaleReason`

```ts
export type LocalWarpStaleReason =
  | 'document-changed'
  | 'layer-changed'
  | 'source-asset-changed'
  | 'source-revision-changed'
  | 'selection-revision-changed'
  | 'base-revision-changed'
  | 'algorithm-version-changed'
  | 'warp-revision-changed'
```

过期原因。

来源：`src/core/warp/revision.ts:27`

### `LocalWarpValidationResult`

```ts
export type LocalWarpValidationResult =
  | { readonly ok: true; readonly value: LocalWarpDefinition }
  | { readonly ok: false; readonly errors: readonly LocalWarpError[] }
```

校验结果：`ok` 时 `value` 为通过校验的同一对象引用（只读）。

来源：`src/core/warp/types.ts:260`

### `MaskCombineInput`

```ts
export interface MaskCombineInput {
  
  readonly base: ProcessorSource
  readonly other: ProcessorSource
  readonly operation: MaskCombineOperation
}
```

来源：`src/processor/types.ts:63`

### `MaskCombineOperation`

```ts
export type MaskCombineOperation = 'replace' | 'intersect' | 'union' | 'subtract'
```

掩码集合运算（MASK-03）：掩码×掩码 → 掩码。

来源：`src/processor/types.ts:61`

### `MaskCompositionParameters`

```ts
export interface MaskCompositionParameters {
  mode: MaskMode
  enabled: boolean
  inverted: boolean
  strength: number
}
```

来源：`src/core/contracts/pixel-contract.ts:17`

### `MaskDisplayParameters`

```ts
export interface MaskDisplayParameters {
  overlayOpacity: number
}
```

来源：`src/core/contracts/pixel-contract.ts:24`

### `MaskInput`

```ts
export interface MaskInput {
  readonly source: ProcessorSource
  readonly mask: ProcessorSource
  readonly mode: 'alpha' | 'luminance' | 'vector'
  readonly inverted: boolean
}
```

来源：`src/processor/types.ts:70`

### `MaskMode`

```ts
export type MaskMode = 'alpha' | 'luminance'
```

来源：`src/core/contracts/pixel-contract.ts:4`

### `MaskOrigin`

```ts
export type MaskOrigin = 'ai' | 'human' | 'mixed'
```

来源：`src/core/document/mask-types.ts:5`

### `MaskRefinementInput`

```ts
export interface MaskRefinementInput {
  readonly source: ProcessorSource
  readonly refinement: MaskRefinement
}
```

来源：`src/processor/types.ts:77`

### `MaskRevision`

```ts
export interface MaskRevision {
  id: string
  origin: MaskOrigin
  sourceRevision: string
  parentRevision?: string
  algorithm?: string
}
```

来源：`src/core/document/mask-types.ts:7`

### `MaskStateUpdate`

```ts
export interface MaskStateUpdate {
  enabled?: boolean
  inverted?: boolean
  refinement?: Partial<MaskRefinement>
}
```

来源：`src/core/document/mask-types.ts:54`

### `NormalizedPoint`

```ts
export interface NormalizedPoint {
  x: number
  y: number
}
```

来源：`src/core/document/types.ts:18`

### `OpenTransaction`

```ts
export interface OpenTransaction {
  options: Omit<TransactionOptions, 'id'> & {
    id: string
    source: HistoryTransactionSource
  }
  baseRevision: number
  forwardPatches: DocumentPatch[]
  reversePatches: DocumentPatch[]
}
```

来源：`src/core/transaction/types.ts:20`

### `OperationDeclaration`

```ts
export interface OperationDeclaration {
  
  readonly id: string
  readonly owner: AutomationOwner
  readonly status: OperationStatus
  
  readonly why: string
}
```

来源：`src/core/capabilities/operation-matrix.ts:24`

### `OperationStatus`

```ts
export type OperationStatus = 'implemented' | 'planned' | 'ui-only'
```

来源：`src/core/capabilities/operation-matrix.ts:22`

### `Paint`

```ts
export type Paint =
  | SolidPaint
  | LinearGradientPaint
  | RadialGradientPaint
  | PatternPaint
```

来源：`src/core/document/types.ts:64`

### `PaintStop`

```ts
export interface PaintStop {
  offset: number
  color: string
}
```

来源：`src/core/document/types.ts:33`

### `PatternPaint`

```ts
export interface PatternPaint {
  kind: 'pattern'
  assetId: string
  repeat: 'repeat' | 'repeat-x' | 'repeat-y' | 'no-repeat'
  offset: NormalizedPoint
  transform?: readonly number[]
}
```

来源：`src/core/document/types.ts:56`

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

### `PixelChannels`

```ts
export type PixelChannels = 'gray' | 'gray-alpha' | 'rgb' | 'rgba'
```

来源：`src/core/contracts/pixel-contract.ts:2`

### `PixelDescription`

```ts
export interface PixelDescription {
  width: number
  height: number
  sampleType: PixelSampleType
  channels: PixelChannels
  alphaMode: AlphaMode
  colorSpace?: string
  transferFunction?: string
  iccProfile?: Uint8Array
}
```

来源：`src/core/contracts/pixel-contract.ts:6`

### `PixelSampleType`

```ts
export type PixelSampleType = 'u8' | 'u16' | 'f32'
```

来源：`src/core/contracts/pixel-contract.ts:1`

### `PluginCleanup`

```ts
export type PluginCleanup = () => void | Promise<void>
```

来源：`src/core/plugins/types.ts:8`

### `PluginDependency`

```ts
export interface PluginDependency {
  id: string
  version?: string
}
```

来源：`src/core/plugins/types.ts:3`

### `PluginSetupContext`

```ts
export interface PluginSetupContext {
  provideService<T>(token: ServiceToken<T>, service: T): Unregister
  getService<T>(token: ServiceToken<T>): T | undefined
  requireService<T>(token: ServiceToken<T>): T
}
```

来源：`src/core/plugins/types.ts:10`

### `Png16Image`

```ts
export interface Png16Image {
  readonly width: number
  readonly height: number
  readonly channels: 3 | 4
  readonly bitDepth: 16
  
  readonly samples: Uint16Array
}
```

16 位 PNG 解码结果的**类型载体**。

放在 core 里而不是 processor 里：core 的降位深实现（`downconvert.ts`）需要这个形状，
而 core 是最低层，不得反向依赖 processor（否则 processor ↔ core 形成类型级环）。
真正的解码实现在 `src/processor/png16.ts`，它从本文件导入并再导出该类型。

来源：`src/core/color/png16-types.ts:9`

### `PngMetadataChunk`

```ts
export interface PngMetadataChunk {
  readonly type: string
  readonly length: number
  readonly offset: number
  readonly crc: number
  readonly valid: boolean
  readonly safeToCopy: boolean
  readonly critical: boolean
}
```

来源：`src/processor/png-metadata-types.ts:8`

### `PngMetadataError`

```ts
export interface PngMetadataError {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
    readonly chunk?: string
  }
}
```

来源：`src/processor/png-metadata-types.ts:76`

### `PngMetadataExif`

```ts
export interface PngMetadataExif {
  readonly length: number
}
```

来源：`src/processor/png-metadata-types.ts:40`

### `PngMetadataIccp`

```ts
export interface PngMetadataIccp {
  readonly name: string
  readonly length: number
  readonly hash: string
}
```

来源：`src/processor/png-metadata-types.ts:34`

### `PngMetadataInput`

```ts
export interface PngMetadataInput {
  readonly source: ProcessorSource
}
```

E5-PNGMETA-01：Rust `png_metadata` 的结构化 JSON 镜像（只读展示用）。

来源：`src/processor/png-metadata-types.ts:4`

### `PngMetadataPhys`

```ts
export interface PngMetadataPhys {
  readonly x: number
  readonly y: number
  readonly unit: number
}
```

来源：`src/processor/png-metadata-types.ts:24`

### `PngMetadataResult`

```ts
export type PngMetadataResult = PngMetadataSuccess | PngMetadataError
```

来源：`src/processor/png-metadata-types.ts:85`

### `PngMetadataSrgb`

```ts
export interface PngMetadataSrgb {
  readonly intent: number
}
```

来源：`src/processor/png-metadata-types.ts:30`

### `PngMetadataSuccess`

```ts
export interface PngMetadataSuccess {
  readonly ok: true
  readonly width: number
  readonly height: number
  
  readonly bitDepth: number
  
  readonly colorType: number
  readonly colorTypeName: string
  readonly chunks: readonly PngMetadataChunk[]
  readonly text: readonly PngMetadataText[]
  readonly gamma?: number | null
  readonly chromaticities?: Readonly<Record<string, number>> | null
  readonly srgb?: PngMetadataSrgb | null
  readonly phys?: PngMetadataPhys | null
  readonly time?: PngMetadataTime | null
  readonly iccp?: PngMetadataIccp | null
  readonly exif?: PngMetadataExif | null
  readonly background?: unknown
  readonly unknownChunks: readonly PngMetadataChunk[]
  readonly crcValid: boolean
}
```

来源：`src/processor/png-metadata-types.ts:53`

### `PngMetadataText`

```ts
export interface PngMetadataText {
  readonly keyword: string
  readonly text: string
  readonly chunkType: string
}
```

来源：`src/processor/png-metadata-types.ts:18`

### `PngMetadataTextEdit`

```ts
export interface PngMetadataTextEdit {
  readonly op: 'set' | 'remove'
  readonly keyword: string
  readonly text?: string
}
```

E5-METADATA-04：PNG 元数据编辑写回（tEXt/gAMA/pHYs）。

来源：`src/processor/png-metadata-write-types.ts:4`

### `PngMetadataTime`

```ts
export interface PngMetadataTime {
  readonly year: number
  readonly month: number
  readonly day: number
  readonly hour: number
  readonly minute: number
  readonly second: number
}
```

来源：`src/processor/png-metadata-types.ts:44`

### `PngMetadataWriteError`

```ts
export interface PngMetadataWriteError {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
  }
}
```

来源：`src/processor/png-metadata-write-types.ts:31`

### `PngMetadataWriteInput`

```ts
export interface PngMetadataWriteInput {
  readonly source: ProcessorSource
  readonly edits: PngMetadataWriteSpec
}
```

来源：`src/processor/png-metadata-write-types.ts:20`

### `PngMetadataWriteResult`

```ts
export type PngMetadataWriteResult = PngMetadataWriteSuccess | PngMetadataWriteError
```

来源：`src/processor/png-metadata-write-types.ts:39`

### `PngMetadataWriteSpec`

```ts
export interface PngMetadataWriteSpec {
  readonly text?: readonly PngMetadataTextEdit[]
  readonly gamma?: number
  readonly phys?: {
    readonly x: number
    readonly y: number
    readonly unit: 0 | 1
  }
}
```

来源：`src/processor/png-metadata-write-types.ts:10`

### `PngMetadataWriteSuccess`

```ts
export interface PngMetadataWriteSuccess {
  readonly ok: true
  readonly blob: Blob
  readonly changed: boolean
}
```

来源：`src/processor/png-metadata-write-types.ts:25`

### `Point`

```ts
export interface Point {
  x: number
  y: number
}
```

来源：`src/engine/types.ts:19`

### `ProcessorCapability`

```ts
export type ProcessorCapability =
  | 'rasterize'
  | 'filter'
  | 'channel'
  | 'mask'
  | 'mask-combine'
  | 'mask-refine'
  | 'selection-mask'
  | 'selection-combine'
  | 'selection-refine'
  | 'liquify'
  | 'brush'
  | 'remove-background'
  | 'solid-key'
  | 'decontaminate-color'
  | 'guided-matting'
  | 'mask-blur'
  | 'mask-sharpen'
  | 'png-trim'
  | 'png-metadata'
  
  | 'png16-decode'
  
  | 'gif-export'
  
  | 'render-document'
  | 'image-metadata'
  | 'png-metadata-write'
  | 'apng-info'
  | 'apng-frames'
  | 'apng-trim'
  | 'apng-align'
  | 'apng-export'
  | 'apng-encode'

```

来源：`src/processor/types.ts:217`

### `ProcessorErrorCode`

```ts
export type ProcessorErrorCode = (typeof PROCESSOR_ERROR_CODES)[number]
```

来源：`src/processor/error-codes.ts:34`

### `ProcessorFailureInjectionOptions`

```ts
export interface ProcessorFailureInjectionOptions {
  
  readonly isEnabled?: () => boolean
}
```

来源：`src/processor/processor-failure-injection.ts:57`

### `ProcessorFailureInjectionStatus`

```ts
export interface ProcessorFailureInjectionStatus {
  readonly enabled: boolean
  readonly armed: boolean
  readonly rule: ProcessorInjectionRule | null
  readonly remaining: number
  readonly firedCount: number
}
```

来源：`src/processor/processor-failure-injection.ts:42`

### `ProcessorFailureInjector`

```ts
export interface ProcessorFailureInjector {
  plan(kind?: ProcessorJobKind, capability?: ProcessorCapability): ProcessorInjectionPlan | undefined
}
```

注入缝：处理器唯一依赖的抽象。由调用方提供实现，库不提供默认实现。

来源：`src/processor/processor-failure-injection.ts:53`

### `ProcessorInjectionPlan`

```ts
export interface ProcessorInjectionPlan {
  readonly delayMs?: number
  readonly error?: Error
}
```

来源：`src/processor/processor-failure-injection.ts:37`

### `ProcessorInjectionRule`

```ts
export interface ProcessorInjectionRule {
  
  readonly kind?: ProcessorJobKind
  
  readonly capability?: ProcessorCapability
  
  readonly afterJobs?: number
  
  readonly delayMs?: number
  
  readonly error?: Error
}
```

来源：`src/processor/processor-failure-injection.ts:24`

### `ProcessorJobKind`

```ts
export type ProcessorJobKind = ProcessorOperation['kind'] | 'export'
```

可被注入的作业类型：所有 Processor 操作，外加导出。

来源：`src/processor/processor-failure-injection.ts:22`

### `ProcessorOperation`

```ts
export type ProcessorOperation =
  | { readonly kind: 'rasterize'; readonly input: RasterizeInput }
  | { readonly kind: 'filter'; readonly input: FilterInput }
  | { readonly kind: 'channel'; readonly input: ChannelInput }
  | { readonly kind: 'mask'; readonly input: MaskInput }
  | { readonly kind: 'mask-combine'; readonly input: MaskCombineInput }
  | { readonly kind: 'mask-refine'; readonly input: MaskRefinementInput }
  | { readonly kind: 'selection-mask'; readonly input: SelectionMaskInput }
  | { readonly kind: 'selection-combine'; readonly input: SelectionCombineInput }
  | { readonly kind: 'selection-refine'; readonly input: SelectionRefineInput }
  | { readonly kind: 'liquify'; readonly input: LiquifyInput }
  | { readonly kind: 'brush'; readonly input: BrushInput }
  | { readonly kind: 'remove-background'; readonly input: CutoutInput }
  | { readonly kind: 'solid-key'; readonly input: SolidKeyInput }
  | { readonly kind: 'decontaminate-color'; readonly input: DecontaminateColorInput }
  | { readonly kind: 'guided-matting'; readonly input: GuidedMattingInput }
  | { readonly kind: 'mask-blur'; readonly input: MaskBlurInput }
  | { readonly kind: 'png-trim'; readonly input: TrimPngInput }
  | { readonly kind: 'png-metadata'; readonly input: PngMetadataInput }
  | { readonly kind: 'image-metadata'; readonly input: ImageMetadataInput }
  | { readonly kind: 'png-metadata-write'; readonly input: PngMetadataWriteInput }
  | { readonly kind: 'apng-info'; readonly input: ApngInfoInput }
  | { readonly kind: 'apng-frames'; readonly input: ApngFramesInput }
  | { readonly kind: 'apng-trim'; readonly input: ApngTrimInput }
  | { readonly kind: 'apng-align'; readonly input: ApngAlignInput }
  | { readonly kind: 'apng-export'; readonly input: ApngExportInput }
  | { readonly kind: 'apng-encode'; readonly input: ApngEncodeInput }
  | { readonly kind: 'apng-encode-begin'; readonly input: ApngEncodeBeginInput }
  | { readonly kind: 'apng-encode-add-frame'; readonly input: ApngEncodeAddFrameInput }
  | { readonly kind: 'apng-encode-finish'; readonly input: ApngEncodeSessionInput }
  | { readonly kind: 'apng-encode-cancel'; readonly input: ApngEncodeSessionInput }
  | { readonly kind: 'mask-sharpen'; readonly input: MaskSharpenInput }
  | { readonly kind: 'local-warp'; readonly input: LocalWarpInput }
  | { readonly kind: 'texture-composite'; readonly input: TextureCompositeInput }
```

来源：`src/processor/types.ts:256`

### `ProcessorResultPatchOptions`

```ts
export interface ProcessorResultPatchOptions {
  readonly assetId?: string
  readonly clearLayerMask?: boolean
}
```

来源：`src/processor/processor-result.ts:5`

### `ProcessorSource`

```ts
export interface ProcessorSource {
  readonly assetId?: string
  readonly blob: Blob
  readonly width: number
  readonly height: number
  readonly mimeType: string
}
```

A browser/WASM-neutral reference to pixels owned by the host.

来源：`src/processor/types.ts:17`

### `ProjectManifest`

```ts
export interface ProjectManifest {
  format: typeof PROJECT_FORMAT
  version: typeof PROJECT_VERSION
  document: EditorDocument
  preview?: {
    assetId?: string
    width?: number
    height?: number
  }
  agentProvenance?: readonly Record<string, unknown>[]
}
```

来源：`src/core/project/project-format.ts:6`

### `ProjectReader`

```ts
export interface ProjectReader {
  read(input: string | Blob): Promise<ProjectManifest>
}
```

来源：`src/core/project/project-reader.ts:4`

### `ProjectWriter`

```ts
export interface ProjectWriter {
  write(manifest: Pick<ProjectManifest, 'document' | 'preview' | 'agentProvenance'>): Promise<Blob>
}
```

来源：`src/core/project/project-writer.ts:3`

### `ProposedPatch`

```ts
export type ProposedPatch = {
  patchId: string
  documentId: string
  baseRevision: number
  operations: readonly ProposedPatchOperation[]
  resultAssets: readonly Record<string, unknown>[]
  provenance: { runId: string; toolKey?: string; contractHash?: string }
  runStatus?: string
}
```

来源：`src/core/commands/ai-result-command.ts:13`

### `ProposedPatchOperation`

```ts
export type ProposedPatchOperation = {
  operation: 'add' | 'replace' | 'remove'
  path: readonly (string | number)[]
  value?: unknown
  layerId?: string
}
```

来源：`src/core/commands/ai-result-command.ts:6`

### `RadialGradientPaint`

```ts
export interface RadialGradientPaint {
  kind: 'radial-gradient'
  center: NormalizedPoint
  radius: number
  stops: PaintStop[]
}
```

来源：`src/core/document/types.ts:49`

### `RasterizeInput`

```ts
export interface RasterizeInput {
  readonly source: ProcessorSource
  readonly width?: number
  readonly height?: number
  readonly metadata?: Readonly<Record<string, unknown>>
}
```

来源：`src/processor/types.ts:35`

### `RasterizeInputOptions`

```ts
export interface RasterizeInputOptions {
  
  readonly mimeType?: string
  
  readonly width?: number
  readonly height?: number
}
```

来源：`src/processor/raster-input.ts:82`

### `RasterizeToPng`

```ts
export type RasterizeToPng = (bytes: Uint8Array, options: RasterizeInputOptions) => Promise<Uint8Array | undefined>
```

来源：`src/processor/raster-input.ts:90`

### `RasterMaskAttachment`

```ts
export interface RasterMaskAttachment {
  asset: DocumentAsset
  sourceRevision: string
  origin?: MaskOrigin
  revisionId?: string
  algorithm?: string
}
```

来源：`src/core/document/mask-types.ts:40`

### `ResizeMode`

```ts
export type ResizeMode = 'size' | 'scale'
```

编辑器的 resize 模式：`size` 以宽高驱动（Text 在既有字号下重排），`scale`
施加非破坏性的 transform scale。用户用 Shift+Z 显式切换，默认 `size`。

来源：`src/engine/types.ts:52`

### `ResolvedAsset`

```ts
export interface ResolvedAsset {
  id: string
  blob: Blob
  source: DocumentAsset['source']
}
```

来源：`src/core/assets/asset-resolver.ts:4`

### `RustLocalWarpCapabilities`

```ts
export interface RustLocalWarpCapabilities {
  readonly algorithm: string
  readonly algorithmVersion: number
  readonly protocolVersion: number
  readonly maxColumns: number
  readonly maxRows: number
  readonly maxDimension: number
  readonly boundaryModes: readonly string[]
  readonly errorCodes: readonly string[]
}
```

Rust 侧报告的能力描述（`local_warp_capabilities` 的 JSON）。

命名带 `Rust` 前缀以区别于 WARP-01 的 `LocalWarpCapabilities`（那是 Core 契约里
声明"本次变形用到了哪些能力标识"的类型），两者语义不同，不可混用。

来源：`src/processor/local-warp-types.ts:48`

### `RustTextureCapabilities`

```ts
export interface RustTextureCapabilities {
  readonly algorithm: string
  readonly algorithmVersion: number
  readonly protocolVersion: number
  readonly maxDimension: number
  readonly projections: readonly string[]
  readonly blendModes: readonly string[]
  readonly errorCodes: readonly string[]
}
```

Rust `texture_capabilities` 的响应。

来源：`src/processor/texture-types.ts:46`

### `RustWasmAsset`

```ts
export interface RustWasmAsset {
  readonly assetId?: string
  readonly bytes: Uint8Array
  readonly width: number
  readonly height: number
  readonly mimeType: string
  readonly metadata?: Readonly<Record<string, unknown>>
}
```

来源：`src/processor/rust-wasm-backend.ts:23`

### `RustWasmProcessorBackend`

```ts
export interface RustWasmProcessorBackend {
  readonly version: string
  readonly capabilities: ReadonlySet<ProcessorCapability>
  initialize?(): Promise<void>
  process(operation: ProcessorOperation): Promise<AssetResult>
  export(input: ExportInput): Promise<Blob>
  
  packProject?(requestJson: string): Promise<Uint8Array>
  
  unpackProject?(bytes: Uint8Array): Promise<string>
  
  decodePng16?(source: Uint8Array): Promise<string>
  
  exportGif?(requestJson: string): Promise<string>
  
  renderDocument?(requestJson: string): Promise<string>
  dispose?(): Promise<void>
  cancelPending?(reason?: string): void
}
```

来源：`src/processor/types.ts:291`

### `RustWasmProcessorBackendOptions`

```ts
export interface RustWasmProcessorBackendOptions {
  readonly processCapabilities?: readonly Exclude<ProcessorCapability, 'export'>[]
}
```

来源：`src/processor/rust-wasm-backend.ts:32`

### `RustWasmProcessorHost`

```ts
export interface RustWasmProcessorHost {
  readonly version: string
  export?(options: unknown, source: Uint8Array): Promise<Uint8Array>
  process?(operation: ProcessorOperation, source: Uint8Array, mask?: Uint8Array, originalSource?: Uint8Array): Promise<RustWasmAsset>
}
```

The small host-facing portion of the WASM facade used by the processor.

The current facade exposes export already. `process` is deliberately
optional: until the Rust ABI provides a pixel-operation endpoint, those
capabilities must not be advertised to Editor Runtime.

来源：`src/processor/rust-wasm-backend.ts:17`

### `RustWasmProcessorOptions`

```ts
export interface RustWasmProcessorOptions {
  
  readonly wasmUrl?: string | URL
  
  readonly jsUrl?: string | URL
}
```

Rus/WASM 处理器的加载参数。

## `wasmUrl` 为什么必须可配

早先实现硬编码 `new URL('/rust_wasm_processor_bg.wasm', origin)`，即放在站点根路径。
这要求 Host 把 16.7MB 的产物放进 `public/`——而 `public/` **不经过 Next 的
`assetPrefix`**，生产环境无法跟随 `.next/` 上传到 CDN。

传入 `wasmUrl` 后，Host 可以把产物放进 `_next/static/`（自动带 CDN 前缀），
或用任意 CDN 地址。

来源：`src/processor/rust-wasm/processor.ts:29`

### `ScopedJobScopes`

```ts
export type ScopedJobScopes = Pick<HistoryScopeManager, 'get' | 'isCurrent'>
```

`HistoryScopeManager` 中本模块需要的最小能力集。

来源：`src/core/contracts/scoped-job.ts:22`

### `ScopedJobToken`

```ts
export interface ScopedJobToken {
  readonly scopeId: string
  readonly sessionRevision: number
  readonly documentId?: string
}
```

把一次异步作业绑定到某个活动 HistoryScope 的会话修订（sessionRevision）上。

解决的核心问题（见 docs/04-editor-architecture/scoped-history.md §5）：
异步 Processor / AI 作业返回时，原来的目标可能已经被切层、切文档、撤销/重做
或关闭子会话改变。此时结果必须被丢弃，而不是写回。

判定完全复用 `HistoryScopeManager.isCurrent`：scope 一关闭即失效，会话修订
一推进即失效（`record` / `undo` / `redo` / `invalidate` 都会推进）。
本模块不重复实现目标快照校验。

来源：`src/core/contracts/scoped-job.ts:15`

### `SelectionBounds`

```ts
export interface SelectionBounds {
  x: number
  y: number
  width: number
  height: number
}
```

来源：`src/core/selection/selection-types.ts:3`

### `SelectionCombineInput`

```ts
export interface SelectionCombineInput {
  readonly base: ProcessorSource
  readonly other: ProcessorSource
  readonly operation: SelectionOperation
}
```

选区布尔（SEL-WASM-01，additive）：复用 Rust `selection-combine` 的两个载荷槽位
（`base` = 基准覆盖度、`other` = 新输入覆盖度；输出恒为不透明灰度覆盖度 PNG）。

`operation` 直接用冻结契约的四种选区运算（`add` 在 Rust 侧映射到 `union` 的 max 语义），
因此 TS 生产路径不再调用 `combineSelectionRasters`（纯 TS naive 实现只用于对拍/测试）。

来源：`src/processor/types.ts:131`

### `SelectionDefinition`

```ts
export type SelectionDefinition =
  | {
      kind: 'raster'
      assetId: string
      width: number
      height: number
      bounds?: SelectionBounds
    }
  | {
      kind: 'vector'
      path: readonly NormalizedPoint[]
      fillRule: 'nonzero' | 'evenodd'
      bounds?: SelectionBounds
    }
  | {
      kind: 'composite'
      operation: Exclude<SelectionOperation, 'replace'>
      left: SelectionDefinition
      right: SelectionDefinition
    }
```

来源：`src/core/selection/selection-types.ts:10`

### `SelectionMaskInput`

```ts
export interface SelectionMaskInput {
  readonly source: ProcessorSource
  readonly selection: SelectionDefinition
  readonly mode: 'alpha' | 'luminance'
  readonly inverted: boolean
}
```

来源：`src/processor/types.ts:117`

### `SelectionMaskOptions`

```ts
export interface SelectionMaskOptions {
  origin?: MaskOrigin
  revisionId?: string
  algorithm?: string
}
```

来源：`src/core/document/mask-types.ts:48`

### `SelectionOperation`

```ts
export type SelectionOperation = 'replace' | 'add' | 'subtract' | 'intersect'
```

来源：`src/core/selection/selection-types.ts:31`

### `SelectionRefineInput`

```ts
export interface SelectionRefineInput {
  readonly source: ProcessorSource
  readonly expandPx: number
  readonly featherPx: number
}
```

选区细化（SEL-WASM-01，additive）：复用 Rust `selection-refine`
（冻结顺序：先形态学后羽化；负 `expandPx` = 收边）。参数按源像素传入，
取整/夹取口径由 Rust 按冻结契约执行（有符号半径：先 |x| 四舍五入再恢复符号）。

来源：`src/processor/types.ts:142`

### `SelectionState`

```ts
export interface SelectionState {
  definition?: SelectionDefinition
  sourceLayerId?: string
  sourceRevision?: string
}
```

来源：`src/core/selection/selection-types.ts:33`

### `ServiceToken`

```ts
export interface ServiceToken<T> {
  readonly id: string
  readonly [serviceType]?: T
}
```

来源：`src/core/services/service-token.ts:3`

### `ShapeLayer`

```ts
export interface ShapeLayer extends BaseLayer {
  type: 'shape'
  
  shape: 'rectangle' | 'ellipse' | 'triangle' | 'line' | 'polygon' | 'path'
  fill: Paint
  stroke?: Paint
  strokeWidth?: number
  radius?: number
  points?: readonly ShapePoint[]
  pathData?: string
}
```

来源：`src/core/document/types.ts:126`

### `SolidPaint`

```ts
export interface SolidPaint {
  kind: 'solid'
  color: string
}
```

来源：`src/core/document/types.ts:38`

### `SpatialDataErrorCode`

```ts
export type SpatialDataErrorCode =
  | 'missing-depth-asset'
  | 'missing-depth-kind'
  | 'metric-depth-needs-unit'
  | 'relative-depth-has-unit'
  | 'invalid-depth-strength'
  | 'invalid-confidence-range'
  | 'invalid-focal-length'
```

空间数据校验错误码。

来源：`src/core/texture/spatial.ts:65`

### `SpatialDataValidation`

```ts
export interface SpatialDataValidation {
  readonly ok: boolean
  readonly code?: SpatialDataErrorCode
  readonly message?: string
}
```

来源：`src/core/texture/spatial.ts:74`

### `TextLayer`

```ts
export interface TextLayer extends BaseLayer {
  type: 'text'
  text: string
  fontFamily: string
  fontSize: number
  
  fontWeight?: number
  fill: Paint
  align: 'left' | 'center' | 'right' | 'justify'
}
```

来源：`src/core/document/types.ts:104`

### `TextureBlendMode`

```ts
export type TextureBlendMode = 'normal' | 'multiply'
```

贴图混合模式（第一版只支持正常覆盖与正片叠底）。

来源：`src/core/texture/types.ts:44`

### `TextureCompositeInput`

```ts
export interface TextureCompositeInput {
  
  readonly source: ProcessorSource
  
  readonly texture: ProcessorSource
  
  readonly textureSize: { readonly width: number; readonly height: number }
  readonly geometry: TextureGeometryProcessor
  
  readonly mask?: ProcessorSource
  
  readonly opacity: number
  readonly blendMode: 'normal' | 'multiply'
}
```

来源：`src/processor/texture-types.ts:30`

### `TextureDraftDefinition`

```ts
export interface TextureDraftDefinition {
  
  readonly layerId: string
  
  readonly sourceAssetId: string
  
  readonly sourceRevision: string
  
  readonly textureAssetId: string
  
  readonly textureRevision: string
  
  readonly textureSize: { readonly width: number; readonly height: number }
  
  readonly bounds: LocalWarpRect
  
  readonly projection: TextureProjectionMode
  
  readonly plane?: TexturePlaneTransform
  
  readonly quad?: TextureQuad
  
  readonly mesh?: TextureMeshTransform
  
  readonly spatial?: TextureSpatialData
  
  readonly maskAssetId?: string
  
  readonly opacity: number

```

贴图定义的完整契约。

来源：`src/core/texture/types.ts:82`

### `TextureErrorCode`

```ts
export type TextureErrorCode =
  | 'missing-layer'
  | 'missing-source-asset'
  | 'missing-texture-asset'
  | 'invalid-texture-size'
  | 'invalid-bounds'
  | 'missing-plane'
  | 'missing-quad'
  | 'degenerate-quad'
  | 'non-convex-quad'
  | 'invalid-opacity'
  | 'invalid-blend-mode'
  | 'invalid-rotation'
  | 'invalid-projection'
  | 'missing-mesh'
  | 'degenerate-mesh'
  | 'invalid-grid'
  | 'invalid-scale'
  | 'invalid-revision'
```

来源：`src/core/texture/types.ts:132`

### `TextureGeometryProcessor`

```ts
export type TextureGeometryProcessor =
  | { readonly mode: 'plane'; readonly plane: TexturePlaneProcessor }
  | { readonly mode: 'quad'; readonly quad: TextureQuadProcessor }
```

与 Rust `TextureGeometry` 的 JSON 形状一致（`mode` 判别字段）。

来源：`src/processor/texture-types.ts:26`

### `TextureMatrix`

```ts
export interface TextureMatrix {
  
  readonly m: readonly number[]
}
```

2D 仿射/单应结果：把归一化纹理坐标 (u, v) ∈ [0,1]² 映射到目标空间。

来源：`src/core/texture/geometry.ts:34`

### `TextureMeshTransform`

```ts
export interface TextureMeshTransform {
  readonly columns: number
  readonly rows: number
  
  readonly points: readonly LocalWarpPoint[]
}
```

网格投影的参数（E7.2）。

顶点按**行优先**存储：`points[row * columns + column]`，行 0 在纹理顶部。
坐标在**目标空间**（与 quad 相同的图层空间），因此可以复用同一套预览换算。

来源：`src/core/texture/types.ts:55`

### `TexturePlaneProcessor`

```ts
export interface TexturePlaneProcessor {
  readonly offset: { readonly x: number; readonly y: number }
  readonly scale: { readonly x: number; readonly y: number }
  readonly rotation: number
}
```

平面贴图参数（目标空间）。

来源：`src/processor/texture-types.ts:11`

### `TexturePlaneTransform`

```ts
export interface TexturePlaneTransform {
  
  readonly offset: LocalWarpPoint
  
  readonly scale: LocalWarpPoint
  
  readonly rotation: number
}
```

平面贴图的参数（纹理坐标空间 → 目标空间）。

来源：`src/core/texture/types.ts:63`

### `TextureProjectionMode`

```ts
export type TextureProjectionMode = 'plane' | 'quad' | 'mesh'
```

纹理到主体的投影模式。

来源：`src/core/texture/types.ts:47`

### `TextureQuad`

```ts
export interface TextureQuad {
  
  readonly topLeft: LocalWarpPoint
  readonly topRight: LocalWarpPoint
  readonly bottomRight: LocalWarpPoint
  readonly bottomLeft: LocalWarpPoint
}
```

四角透视的参数：纹理四角在**目标空间**的位置。

来源：`src/core/texture/types.ts:73`

### `TextureQuadProcessor`

```ts
export interface TextureQuadProcessor {
  readonly topLeft: { readonly x: number; readonly y: number }
  readonly topRight: { readonly x: number; readonly y: number }
  readonly bottomRight: { readonly x: number; readonly y: number }
  readonly bottomLeft: { readonly x: number; readonly y: number }
}
```

四角透视参数（顺序：左上 → 右上 → 右下 → 左下）。

来源：`src/processor/texture-types.ts:18`

### `TextureSpatialData`

```ts
export interface TextureSpatialData {
  
  readonly depthAssetId?: string
  readonly depthRevision?: string
  readonly kind: DepthKind
  
  readonly unit?: DepthUnit
  
  readonly normalAssetId?: string
  readonly normalRevision?: string
  
  readonly confidenceAssetId?: string
  readonly confidenceRevision?: string
  
  readonly depthStrength: number
  
  readonly minConfidence?: number
  
  readonly focalLength?: number
}
```

空间辅助数据的来源与语义。

来源：`src/core/texture/spatial.ts:35`

### `TextureValidationError`

```ts
export interface TextureValidationError {
  readonly code: TextureErrorCode
  readonly path: string
  readonly message: string
}
```

结构化的校验错误（fail closed，不抛裸字符串）。

来源：`src/core/texture/types.ts:126`

### `TextureValidationResult`

```ts
export interface TextureValidationResult {
  readonly ok: boolean
  readonly errors: readonly TextureValidationError[]
}
```

来源：`src/core/texture/types.ts:152`

### `TransactionContext`

```ts
export interface TransactionContext extends CommandContext {}
```

来源：`src/core/transaction/types.ts:18`

### `TransactionOptions`

```ts
export interface TransactionOptions {
  kind: HistoryTransactionKind
  source?: HistoryTransactionSource
  label: string
  id?: string
  baseRevision?: number
  
  mergeKey?: string
}
```

来源：`src/core/transaction/types.ts:5`

### `Transform`

```ts
export interface Transform {
  x: number
  y: number
  scaleX: number
  scaleY: number
  rotation: number
  skewX: number
  skewY: number
  flipX: boolean
  flipY: boolean
  pivot: NormalizedPoint
}
```

来源：`src/core/document/types.ts:70`

### `TrimPngBounds`

```ts
export interface TrimPngBounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}
```

E5-PNGTRIM-01：按 Alpha 透明边界裁切 PNG。

来源：`src/processor/types.ts:83`

### `TrimPngInput`

```ts
export interface TrimPngInput {
  readonly source: ProcessorSource
  
  readonly threshold?: number
  
  readonly padding?: number
}
```

来源：`src/processor/types.ts:90`

### `TrimPngMetadata`

```ts
export interface TrimPngMetadata {
  readonly bounds: TrimPngBounds
  readonly original: { readonly width: number; readonly height: number }
  readonly empty: boolean
}
```

来源：`src/processor/types.ts:98`

### `Unregister`

```ts
export type Unregister = () => void
```

来源：`src/core/services/service-token.ts:8`

### `ViewportState`

```ts
export interface ViewportState {
  zoom: number
  pan: Point
}
```

来源：`src/engine/types.ts:24`
