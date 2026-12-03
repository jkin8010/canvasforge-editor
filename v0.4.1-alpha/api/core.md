<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/api/core/ · 版本 v0.4.1-alpha · 源文件 由 src 的公开导出类型生成 -->

# 核心模型

> 文档模型、命令与历史、插件注册表、选择集、贴图与资源。

- 导入路径：`@jkin8010/canvasforge-editor/core`
- 源码入口：`src/core/index.ts`
- 导出符号：343 个，来自 57 个模块

本页由 `pnpm docs:api` 从类型声明实时抽取，不作手工编辑。

## 函数（139）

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

### `createPlaneMatrix`

```ts
function createPlaneMatrix(definition: TextureDraftDefinition): TextureMatrix | undefined
```

平面贴图：构造把单位方形映射到目标矩形的仿射矩阵。

纹理坐标 (u,v) 先按纹理尺寸缩放到目标像素尺度（`scale`），旋转 `rotation`，
再平移到 `offset`。u/v = 0 对应目标空间里纹理的左上角。

来源：`src/core/texture/geometry.ts:45`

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

### `depthScaleAt`

```ts
function depthScaleAt(depth: number, strength: number): number
```

计算某个归一化位置的**深度缩放系数**。

来源：`src/core/texture/spatial.ts:133`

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

### `quadSignedArea`

```ts
function quadSignedArea(quad: TextureQuad): number
```

四边形有向面积（正 = 顺时针/屏幕坐标 y 向下时的一致朝向）。

来源：`src/core/texture/geometry.ts:225`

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

## 类（12）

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

### `ProposedPatchError`

```ts
export class ProposedPatchError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
  }
}
```

来源：`src/core/commands/ai-result-command.ts:23`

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

## 常量与实例（33）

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

### `DEFAULT_SNAP_DISTANCE`

```ts
const DEFAULT_SNAP_DISTANCE: 8
```

来源：`src/core/document/transform-constraints.ts:4`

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

## 类型别名（159）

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

### `CanvasDefinition`

```ts
export interface CanvasDefinition {
  width: number
  height: number
  background: Paint
}
```

来源：`src/core/document/types.ts:12`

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

### `EffectiveMaskResult`

```ts
export interface EffectiveMaskResult {
  value: number
  sourceValue: number
}
```

来源：`src/core/contracts/pixel-contract.ts:28`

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

### `HostAssetSource`

```ts
export interface HostAssetSource {
  kind: 'host'
  id: string
}
```

来源：`src/core/document/types.ts:162`

### `ImageLayer`

```ts
export interface ImageLayer extends BaseLayer {
  type: 'image'
  assetId: string
}
```

来源：`src/core/document/types.ts:99`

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

### `ResolvedAsset`

```ts
export interface ResolvedAsset {
  id: string
  blob: Blob
  source: DocumentAsset['source']
}
```

来源：`src/core/assets/asset-resolver.ts:4`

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

### `Unregister`

```ts
export type Unregister = () => void
```

来源：`src/core/services/service-token.ts:8`
