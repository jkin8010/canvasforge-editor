<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/local-warp-and-agent-edit/ · 版本 v0.4.2-alpha · 源文件 docs/04-editor-architecture/local-warp-and-agent-edit.md -->

# 局部网格变形与 Agent 图像编辑

- 更新：2026-10-19
- 范围：对当前选择区域或单个图层进行 Photoshop 类局部网格点变形；Canvas 负责低延迟预览，Rust/WASM 负责可复现的高质量重采样，image-edit / Design Agent 负责可选的模型候选结果。

## 1. 用户目标

用户可以先在画布中选择区域或图层，再生成规则网格/控制点，拖动局部控制点观察拉伸、压缩、弯曲和透视变化。变形必须是非破坏性的：源图像、Selection/Mask 和网格参数分离保存；用户可以继续编辑、撤销、取消或确认。确认后才生成一次文档事务，取消不污染主文档。

模型协作不是替代 Canvas 操作：Canvas 先提供用户可理解的草稿和参数；用户可以把源图版本、选择范围、Mask、网格拓扑和变形意图交给 image-edit / Design Agent，模型返回候选图像或候选网格，用户预览、比较并接受/拒绝。

## 2. 数据契约

建议新增稳定的 `LocalWarpDefinition`（名称可由实现 Agent 提案后冻结）：

- `sourceAssetId`、`sourceRevision`、`documentId`、`layerId?`、`selectionRevision?`；
- `space`: `layer` 或 `document-selection`，明确网格坐标是在图层局部坐标还是文档像素坐标；
- `bounds`、`columns`、`rows`、控制点数组和点的稳定 ID；
- 每个控制点的源坐标、当前坐标、可选 pin/lock/weight；
- `interpolation`: 第一版固定一种可复现算法（建议规则网格双线性/分片仿射），后续再增加 MLS/TPS；
- `previewQuality` 与 `renderQuality` 只能影响计算质量，不能改变几何结果；
- `maskAssetId?` / `selectionDefinition?`：限定哪些像素受影响；边界外保持原图；
- `baseRevision`、`warpRevision`、算法版本和能力标识，供异步结果丢弃与迁移。

不把实时控制点位置直接写进普通图层 `transform.scaleX/scaleY`；普通 Transform 是整体变换，Local Warp 是局部网格变形，二者必须可叠加且顺序明确。网格只表达几何，纹理/贴图遮挡仍由既有 Mask/Texture 草稿管理。

## 3. 交互要求

- 入口：选择一个图层，或先建立像素 Selection，再点击“局部网格变形”。没有有效源图时禁用。
- Canvas：显示网格、控制点、受影响范围和 Mask/Selection overlay；拖拽控制点实时预览。点选、框选、添加/删除控制点和网格密度属于后续增强，第一版可固定规则网格并支持列/行数属性。
- 属性栏：网格行列、插值算法、影响范围、边界模式、精确坐标、重置网格、预览质量、应用/取消。
- 视图：主体合成预览与沉浸式网格/纹理预览共享同一 Warp Draft；属性栏改值必须反映到 Canvas，Canvas 拖点也必须同步属性栏。
- History：进入 Warp 子 History；拖拽期间不逐帧产生主 History。确认写入一个可重放的 Warp 操作或派生资源，取消丢弃草稿；子 Undo 不撤销此前的导入/AI/Mask。
- 快捷键和指针事件必须在工具作用域内处理，不能让 Leafer 的普通选择框同时移动图层。拖动控制点时需要有明确的 `data-canvasforge-region`/测试钩子。

## 4. AI / Design Agent 交接

### 请求

请求必须包含：源 Asset revision、可选 Selection/Mask revision、文档尺寸、网格拓扑、控制点当前/目标位置、变形意图、质量预算和能力版本。不要把本地文件 URL、临时 Blob URL 或当前 viewport zoom 作为模型契约。

### 响应

第一版允许两类结果：

1. `candidateWarp`：模型返回网格控制点/Mask/置信度，仍由本地 Processor 渲染预览；
2. `candidateAsset`：模型返回一张完整图像及来源/尺寸/色彩/Mask 元数据，用于对比预览。

候选结果必须带 `documentId`、`baseRevision`、源资源 revision、provider/model/runId、能力版本和过期时间。接受前重新校验 revision；接受只生成一次 ProposedPatch/History 事务，拒绝和过期结果不改文档。未知模型字段放入插件 namespace，不进入 Core 固定字段。

### 隐私与失败

宿主插件决定是否上传原图、Mask 或局部裁剪；Core 只提供经过授权的字节/区域引用。模型不可用时本地网格变形仍可用；模型失败、取消、超时和低置信度必须显示，不能静默回退成“成功”。

## 5. 质量与兼容性

- Canvas 预览允许 GPU/Canvas 快速路径，但正式导出和 Agent 接受后的资产必须走 Rust/WASM 高质量路径，并记录算法版本。
- 选区外像素必须保持 byte/像素语义不变；边缘由选择覆盖率和边界模式决定，不能产生未声明的整层缩放。
- 透明像素、半透明边缘、旋转图层、负缩放、越界网格、空选择和高 DPI 必须有 fixtures。
- 同一输入、同一网格和同一算法版本在 Native/WASM 得到相同几何结果；PNG 压缩字节不要求一致。

## 6. 参考实现边界

第一版只实现规则网格局部变形和固定插值；自由变形、TPS/MLS、自动人体/脸部控制点、内容感知补像素和 3D 深度变形分别作为后续能力。模型生成的“补全新内容”不应伪装成纯网格变形，必须以 `candidateAsset` 另行标识。

## 7. WARP-01 契约冻结点（2026-10-30）

WARP-01 只交付契约与纯函数，不含 React UI、不改 Rust、不接 AI Provider。代码位置 `src/core/warp/`（`types.ts` / `definition.ts` / `grid.ts` / `revision.ts` / `index.ts`），单测 `tests/core/warp/`。这一节记录已冻结的名字与语义，WARP-02/03/04 以此为准，改名或改语义必须走算法/契约版本升级。

### 7.1 已冻结的类型名

| 名字 | 作用 |
| --- | --- |
| `LocalWarpDefinition` | 主契约：`sourceAssetId`、`sourceRevision`、`documentId`、`layerId?`、`selectionRevision?`、`space`、`bounds`、`columns`、`rows`、`controlPoints`、`interpolation`、`edgeMode`、`influence`、`previewQuality`、`renderQuality`、`maskAssetId?`、`selectionDefinition?`、`baseRevision`、`warpRevision`、`algorithmVersion`、`capabilities` |
| `LocalWarpControlPoint` | `id`（稳定 ID）、`column`/`row`（网格下标）、`source`（源坐标）、`position`（当前坐标）、可选 `pinned`/`locked`/`weight` |
| `LocalWarpSpace` | `'layer' | 'document-selection'`，见 7.3 |
| `LocalWarpInterpolation` | `'bilinear-grid'`（唯一实现）；`'mls-affine'` / `'thin-plate-spline'` 仅为预留扩展位，校验阶段以 `unsupported-interpolation` 拒绝 |
| `LocalWarpQuality` | `'draft' | 'standard' | 'high'`，只影响计算质量 |
| `LocalWarpEdgeMode` | `'clamp' | 'transparent'` |
| `LocalWarpInfluence` | `'mask' | 'warp-bounds'` |
| `LocalWarpCapabilities` | `required` / `optional` 能力列表；未知必需能力整份拒绝，未知可选能力允许降级透传 |
| `LocalWarpGridTopology` / `LocalWarpGridNode` / `LocalWarpIndexLayout` / `LocalWarpCellCorners` | 网格拓扑与索引布局 |
| `LocalWarpAffectedArea` | 源 bounds ∪ 目标 bounds，带 `exceedsSource` |
| `LocalWarpRevisionRef` / `LocalWarpStaleReason` | 异步结果 freshness 契约 |
| `LocalWarpError` / `LocalWarpErrorCode` / `LocalWarpValidationResult` | 结构化校验错误 |

常量：`WARP_ALGORITHM_VERSION = 1`、`LOCAL_WARP_INTERPOLATION = 'bilinear-grid'`、`WARP_GRID_MAX_COLUMNS = WARP_GRID_MAX_ROWS = 64`、`WARP_GRID_MIN_DIVISIONS = 1`（即最小 2×2 节点）、能力标识 `warp.rule-grid`、`warp.transform-compose`（必需）、`warp.selection-mask`、`warp.control-weight`（可选）。

### 7.2 已冻结的纯函数签名

- 校验：`validateLocalWarpDefinition(value)` → `{ ok: true, value } | { ok: false, errors }`；`isValidLocalWarpDefinition`；`collectLocalWarpErrorCodes`；工厂 `createLocalWarpDefinition(input)`（只补默认值，不做几何校验）。
- 拓扑：`createLocalWarpGrid(bounds, columns, rows)`、`createLocalWarpGridFromDefinition(definition)`、`createLocalWarpIndexLayout(columns, rows)`、`localWarpNodeIndex` / `localWarpCellCoordinate`、`localWarpCellCorners` / `listLocalWarpCellCorners`。
- 索引：`createLocalWarpControlPointIndex`、`findLocalWarpControlPoint(id)`、`findLocalWarpControlPointAt(column, row)`。
- 受影响区域：`computeLocalWarpAffectedArea`、`computeLocalWarpTargetBounds`、`unionRect`、`isLocalWarpPointAffected`、`isLocalWarpRectAffected`、`isLocalWarpPointInRect`。
- revision：`checkLocalWarpResultFreshness` / `isLocalWarpResultCurrent`、`toLocalWarpRevisionRef`、`computeLocalWarpGeometryKey`、`withLocalWarpQuality`、`withLocalWarpControlPosition`（不可变更新，位移时 `warpRevision + 1`）。

### 7.3 坐标空间语义（冻结）

- `space: 'layer'`：网格与所有控制点坐标都在**源资产像素坐标**（原点在资产左上角、y 向下，1 单位 = 1 源像素），**与图层 Transform 无关**。网格 `bounds` 必须落在资产矩形内，控制点 `source` 必须在 `bounds` 内；控制点 `position` 允许被拖出资产矩形（越界行为由 `edgeMode` 决定）。该空间与 `selection-coordinates.ts` 的“选区像素 = 源资产像素”一致。
- `space: 'document-selection'`：网格与控制点在**文档像素坐标**。必须绑定 `selectionRevision`，且提供 `maskAssetId` 或 `selectionDefinition` 之一，`influence` 必须为 `mask`。`selectionDefinition` 在契约中是 `unknown`：Selection 向量定义使用归一化坐标，跨空间换算属于选区/Processor 职责，Warp 契约只搬运不解释。
- 两套空间都是**纯几何、与 DPR/zoom/viewport 无关**的；UI 传入的控制点必须先投影到对应空间再写入定义。

### 7.4 与整体 Transform 的叠加顺序（冻结）

合成顺序固定为 `文档坐标 = 图层Transform( 网格变形( 源资产坐标 ) )`：网格先在源资产坐标里把像素搬到位，整体 Transform 再作用于结果。**不得把实时控制点写进 `transform.scaleX/scaleY`**。落地方案是确认后生成派生资产替换图层图像源、Transform 数值保持原值；撤销走一次主 History 事务。

### 7.5 质量不影响几何（冻结点，可断言）

`previewQuality` / `renderQuality` 只影响计算质量。冻结断言：同一几何内容在任意质量档位下 `computeLocalWarpGeometryKey` 相同、`createLocalWarpGridFromDefinition` 相同、`computeLocalWarpAffectedArea` 相同（见 `tests/core/warp/revision.test.ts`）。几何指纹只包含 space、bounds、行列、各控制点 (column,row)/source/position、interpolation、edgeMode 与 algorithmVersion，**不包含**质量字段，也不包含 mask/selection。

### 7.6 错误码（`LocalWarpErrorCode`，fail closed）

`missing-field`、`invalid-type`、`invalid-number`、`invalid-revision`、`bounds-outside-source`（预留，当前由 `control-point-outside-source` 覆盖）、`grid-too-small`、`grid-too-large`、`invalid-topology`（数量 ≠ columns × rows，或同一节点多个控制点）、`duplicate-control-point-id`、`control-point-out-of-grid`、`control-point-missing`、`control-point-outside-source`、`unsupported-interpolation`、`unsupported-capability`、`invalid-quality`、`invalid-edge-mode`、`invalid-influence`、`selection-required`。

错误是**结构化数据**（`code` + `path` + 中文 `message`），不抛裸字符串；检查阶段顺序固定：字段 → 网格 → 控制点 → 算法/能力 → 坐标空间联动。

### 7.7 过期（stale）结果判定顺序

`checkLocalWarpResultFreshness(requested, current)` 按固定顺序返回首个不匹配原因：`document-changed` → `layer-changed` → `source-asset-changed` → `source-revision-changed` → `selection-revision-changed` → `base-revision-changed` → `algorithm-version-changed` → `warp-revision-changed`。前四项与 `checkSelectionResultFreshness` 保持一致，便于统一日志；**用户继续拖点（`warpRevision` 变化）会让旧网格结果过期**。

### 7.8 留给 WARP-02 / 03 / 04 的接口边界

- **WARP-02（Canvas 交互）**：只允许经 `createLocalWarpDefinition` / `withLocalWarpControlPosition` / `withLocalWarpQuality` 产生新定义，不要直接改对象；网格显示用 `createLocalWarpGridFromDefinition` + `localWarpCellCorners`，overlay 范围用 `computeLocalWarpAffectedArea`/`isLocalWarpPointAffected`；拖点期间不逐帧写主 History，进入 Warp 子 History（`HistoryScopeManager` 当前 `HistoryScopeKind` 尚无 `warp` 成员，需协调人评估是否扩展该枚举，本卡未改）。
- **WARP-03（Rust/WASM）**：输入 = `LocalWarpDefinition` + 源 `PixelDescription` + 资产尺寸；顶点布局 = `LocalWarpIndexLayout`（行优先 `row * columns + column`），单元四角顺序为左上 → 右上 → 右下 → 左下；算法只允许 `bilinear-grid`（`WARP_ALGORITHM_VERSION = 1`），实现必须与 `computeLocalWarpGeometryKey` 的几何字段一一对应，不得读取质量字段来决定几何；返回结果必须带 `toLocalWarpRevisionRef` 快照供 freshness 校验。
- **WARP-04（AI 候选）**：候选 `candidateWarp` 必须携带完整 `LocalWarpDefinition` + revision 快照 + provenance，接受前重新跑 `validateLocalWarpDefinition` 与 `checkLocalWarpResultFreshness`；`candidateAsset` 走 Asset 路径，不入 Warp 定义。
- **本卡未覆盖、需后续任务明确**：持久化/`.mopng` 序列化键名（WARP-02 确认写入时定）、`HistoryScopeKind` 是否增加 `warp`、`migrateLocalWarpDefinition` 迁移入口（当前算法版本只有一个，校验直接拒绝不匹配版本）。

## 8. WARP-02/03/05 实施落地（2026-10-30）

本节记录实现侧已经发生的事实、以及实施中暴露并修正的真实缺陷。契约（§7）未变。

### 8.1 代码分布

| 层 | 位置 | 职责 |
| --- | --- | --- |
| 契约 | `src/core/warp/**` | WARP-01 冻结的类型与纯函数 |
| 几何 | `src/react/warp/warp-geometry.ts` | 双线性网格映射：`warpPoint` / `locateWarpCell` / `warpGridPolylines` / `isWarpGridIdentity` |
| 草稿 | `src/react/warp/warp-session.ts` | 纯 reducer：`moveControlPoint` / `setGridSize` / `resetGrid` / `setQuality` / `beginApply` / `cancelled`；`isWarpResultFresh` 丢弃迟到结果 |
| 门禁 | `src/react/warp/warp-integration.ts` | `createWarpEntry` 决定能否进入、`isWarpTargetAlive` 判定草稿是否已过期 |
| 叠层 | `src/react/warp/warp-overlay.tsx` + `warp-overlay-geometry.ts` | DOM canvas 网格与控制点；命中半径内才吞指针事件 |
| 属性栏 | `src/react/warp/warp-options-bar.tsx` | 行列、质量、精确坐标、重置/应用/取消 |
| 桥接 | `src/react/warp/warp-processor-bridge.ts` | 定义 → Rust wire 形状；Rust 错误码 → i18n key |
| 应用 | `src/react/warp/warp-apply.ts` | 唯一的写文档路径：revision 前校验 → 重采样 → 后校验 → 一笔 History |
| Rust | `experiments/.../src/local_warp.rs` | 反向双线性重采样（Native + wasm 导出） |

### 8.2 两处**维度语义**必须换算（易错）

- **网格维度**：`LocalWarpDefinition.columns/rows` 是**顶点数**，Rust `local_warp` 的 `columns/rows` 是**单元格数**，期望 `(columns+1) × (rows+1)` 个顶点。桥接层必须减 1，否则 Rust 以 `INVALID_GRID` 拒绝。
- **坐标空间**：网格铺满**源资产像素**，不是图层在文档中的显示尺寸。图层被缩放时两者不同；用图层尺寸建网格会得到超出源图的顶点并被 `GRID_OUT_OF_BOUNDS` 拒绝。

### 8.3 实施中修正的真实缺陷

1. **wasm-bindgen free function 不在 `WasmFacade` 上**：`local_warp` / `local_warp_rgba` / `local_warp_capabilities` 是模块级 `#[wasm_bindgen] pub fn`，`createRustWasmLoader` 只实例化 `WasmFacade`，导致 `instance.local_warp` 恒为 `undefined`，能力判断静默失败（报"ABI 不可用"）。已在 loader 中显式并入。
2. **Processor 缺少 `localWarp` 方法**：`ImageProcessor` 契约新增可选方法后，`RustWasmImageProcessor` 未实现，入口按钮因此永远 disabled。
3. **`HistoryScopeKind` 缺 `warp`**：已在 `src/core/contracts/history-scope.ts` 增加该成员（`HistoryScopeManager` 不按 kind 分支，行为不变）。

### 8.4 验收证据（可复跑）

```
npx tsc --noEmit                 # 通过
npx vitest run                   # 163 files / 1187 tests 通过
cargo test --locked              # 193 passed（rust-processor）
npx playwright test tests/e2e/warp.spec.ts --project=chromium   # 3 passed
```

Playground 入口：场景选 `local-warp`（位图 PNG）→ 图层右键「局部网格变形」→ 拖动控制点 → 属性栏「应用」。

### 8.5 边界与未完成项

- 边界模式只实现 `clamp`；`transparent` 在契约中存在但 Rust 未实现，应用时**显式拒绝**而不是静默按 clamp 渲染。
- SVG 源图层被显式拒绝（需先栅格化），不做隐式转换。
- AI 候选（WARP-04）与 Mask 限定范围的 E2E 尚未接入；`EDITOR_AGENT_BRIDGE_AUTH_VERIFIED` 仍为 false。
- `.mopng` 持久化键名与 `migrateLocalWarpDefinition` 迁移入口仍未定义。
