/**
 * Local Warp 数据契约（WARP-01 冻结）。
 *
 * 局部网格变形（Local Warp）是**非破坏性**的几何编辑：源资产（asset）+ 源 revision +
 * 规则网格拓扑（columns × rows）+ 每个控制点的源坐标/当前坐标，构成一份可序列化、
 * 可重放、可交给 Rust/WASM Processor 的 `LocalWarpDefinition`。确认后由 Processor
 * 重采样得到派生资产；取消/过期不写文档。
 *
 * ## 与整体 Transform 的关系（硬约束）
 *
 * - **不把实时控制点写进普通图层 `transform.scaleX/scaleY`**。普通 Transform 是整体
 *   仿射（位移/缩放/旋转/斜切/翻转），Local Warp 是网格内部逐点的非仿射变形；两者
 *   语义不同，混写会破坏图层几何的可解释性与既有变换约束（transform-constraints）。
 * - 二者**可叠加，顺序固定**，合成公式为
 *   `文档坐标 = 图层Transform( 网格变形( 源资产坐标 ) )`
 *   即：先在**源资产坐标**里按网格把像素搬到目标位置，再做图层 Transform 的整体映射。
 *   控制点坐标永远不经过图层 Transform 求值（见 `space` 字段），所以改 Transform
 *   不会移动网格，改网格也不会改 Transform 数值。
 * - 合成落地的唯一途径：确认 Warp 后生成派生资产并替换图层图像源；图层 Transform
 *   保持原值，视觉结果 = 派生资产 + 既有 Transform。WARP-02/03 实现时必须遵守此顺序。
 *
 * ## 坐标系（`space`）
 *
 * - `'layer'`：网格与控制点坐标位于**源资产像素坐标（source pixel）**，原点在资产左上角，
 *   单位 1 = 1 源像素，y 轴向下。`bounds` 必须落在资产矩形 `[0,w] × [0,h]` 内；
 *   控制点源坐标同样受此约束，当前坐标（拖拽后）允许被拖出资产矩形（越界由边界模式决定）。
 *   该空间与图层 Transform 无关，因此与 `selection-coordinates.ts` 的“选区像素 = 源资产像素”一致。
 * - `'document-selection'`：网格与控制点坐标位于**文档像素坐标（document pixel）**，
 *   1 单位 = 1 文档像素。必须同时提供 `selectionRevision` 与
 *   `maskAssetId` / `selectionDefinition` 之一，用来限定哪些像素受影响。
 *
 * 两套空间都是**纯几何、与 DPR/zoom 无关**的：同一输入在任何缩放、任何设备像素比下
 * 得到逐位相同的控制点坐标与受影响区域（同 CUT-01A 的 DPR 规则）。
 *
 * ## 质量（quality）语义
 *
 * `previewQuality` / `renderQuality` **只影响计算质量**（采样方式、滤波、超采样倍数、
 * 是否分块），**不改变几何结果**：同一 `LocalWarpDefinition` 在任意质量档位下，
 * 控制点坐标、网格拓扑、受影响 bounds、几何映射保持一致（见 `warp-geometry-key`）。
 * 质量档位不得参与缓存键的几何部分，也不得写进资产 revision 的几何语义。
 */

/**
 * 网格坐标空间。
 * - `layer`：源资产像素坐标（推荐，与图层 Transform 解耦）；
 * - `document-selection`：文档像素坐标，必须与 Selection/Mask revision 绑定。
 */
export type LocalWarpSpace = 'layer' | 'document-selection'

/** 两个点/矩形使用的坐标空间。 */
export type LocalWarpCoordinateSpace = LocalWarpSpace

/**
 * 插值算法标识。
 *
 * 第一版**只实现** `bilinear-grid`（规则网格双线性 / 分片仿射，可复现、Native/WASM 同几何）。
 * `mls-affine` / `thin-plate-spline` 为预留扩展位：类型上可表达，但 WARP-01 的校验会以
 * `unsupported-interpolation` 拒绝，Processor 也不得实现。新增算法必须提升
 * `WARP_ALGORITHM_VERSION` 并同步 Native/WASM fixtures。
 */
export type LocalWarpInterpolation = 'bilinear-grid' | 'mls-affine' | 'thin-plate-spline'

/** 第一版唯一可用的插值算法。 */
export const LOCAL_WARP_INTERPOLATION: LocalWarpInterpolation = 'bilinear-grid'

/** 算法版本；几何语义任何变化都必须递增。 */
export const WARP_ALGORITHM_VERSION = 1

/** 网格拓扑上限（防止 UI/序列化异常产生超大网格把 Processor 拖死）。 */
export const WARP_GRID_MIN_DIVISIONS = 1
export const WARP_GRID_MAX_COLUMNS = 64
export const WARP_GRID_MAX_ROWS = 64

/**
 * 质量档位：**只影响计算质量，不改变几何结果**。
 * - `draft`：Canvas 实时预览（低分辨率/快速采样）；
 * - `standard`：常规渲染；
 * - `high`：导出与 Agent 接受后的正式资产。
 */
export type LocalWarpQuality = 'draft' | 'standard' | 'high'

/** 质量档位枚举（供 UI 与校验使用）。 */
export const LOCAL_WARP_QUALITIES: readonly LocalWarpQuality[] = ['draft', 'standard', 'high']

/** 网格边界模式：控制点被拖到 `bounds` 外时如何取源像素。 */
export type LocalWarpEdgeMode = 'clamp' | 'transparent'

/**
 * 受影响区域边界语义：
 * - `mask`：只在 Mask/Selection 覆盖度内的像素受影响，覆盖度外逐像素保持不变；
 * - `warp-bounds`：`bounds` 外保持原样，`bounds` 内全部按网格重采样（仍需与 Mask 求交）。
 */
export type LocalWarpInfluence = 'mask' | 'warp-bounds'

/** 矩形，语义随 `space` 变化（源资产像素或文档像素）。 */
export interface LocalWarpRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 点，语义随 `space` 变化。 */
export interface LocalWarpPoint {
  readonly x: number
  readonly y: number
}

/**
 * 单个控制点。
 *
 * - `id`：稳定 ID（跨拖拽/撤销/Agent 候选保持一致，Processor 用它做对拍与 diff）；
 * - `column` / `row`：在规则网格中的下标（0 起），必须落在 `[0, columns-1] × [0, rows-1]`；
 * - `source`：控制点的**源坐标**（静止状态下的网格节点位置，由 `bounds` + 拓扑推导，可被显式覆盖）；
 * - `position`：控制点的**当前坐标**（用户拖拽后）；
 * - `pinned`：钉住，交互层禁止拖拽（Processor 不关心，仍按 `position` 计算）；
 * - `locked`：锁定源坐标，只有形成网格的边界点允许锁定（交互层约束）；
 * - `weight`：影响权重 `[0, 1]`，第一版 `bilinear-grid` 忽略该字段，仅为 MLS/TPS 预留。
 */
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

/**
 * 文档 revision 引用：用于拒绝过期结果（stale result）。
 *
 * 只比较字段，不做任何 I/O；语义与 `checkSelectionResultFreshness` 一致。
 */
export interface LocalWarpRevisionRef {
  readonly documentId: string
  readonly layerId?: string
  readonly sourceAssetId: string
  readonly sourceRevision: string
  readonly selectionRevision?: string
}

/**
 * 能力标识：声明生成该定义的一方支持哪些可选字段。
 *
 * 消费方必须**只依赖自己认识的能力**；遇到未知可选能力可以降级（例如忽略 `weight`），
 * 但遇到未知**必需**能力必须整份拒绝（fail closed）。
 */
export interface LocalWarpCapabilities {
  /** 该定义需要消费方理解的必需能力列表。 */
  readonly required: readonly string[]
  /** 该定义可携带的可选能力列表。 */
  readonly optional: readonly string[]
}

/** WARP-01 冻结的必需能力：规则网格 + 控制点。 */
export const WARP_CAPABILITY_RULE_GRID = 'warp.rule-grid'
/** WARP-01 冻结的必需能力：几何与图层 Transform 可叠加。 */
export const WARP_CAPABILITY_TRANSFORM_COMPOSE = 'warp.transform-compose'
/** 可选能力：Selection/Mask 限定影响区域。 */
export const WARP_CAPABILITY_SELECTION_MASK = 'warp.selection-mask'
/** 预留可选能力：控制点权重（MLS/TPS 使用）。 */
export const WARP_CAPABILITY_CONTROL_WEIGHT = 'warp.control-weight'

/** WARP-01 支持的必需能力集合（校验用）。 */
export const WARP_REQUIRED_CAPABILITIES: readonly string[] = [
  WARP_CAPABILITY_RULE_GRID,
  WARP_CAPABILITY_TRANSFORM_COMPOSE,
]

/**
 * Local Warp 的完整数据契约。
 *
 * 不可变值：所有修改都产生新对象（与 `ScopedDraftHistory` 的快照语义一致），
 * 不做原地修改。
 */
export interface LocalWarpDefinition {
  /** 源资产 ID（`DocumentAsset.id`）。 */
  readonly sourceAssetId: string
  /** 源资产内容 revision（`getAssetRevision(asset)`），用于拒绝过期结果。 */
  readonly sourceRevision: string
  /** 所属文档。 */
  readonly documentId: string
  /** 目标图层；`document-selection` 空间下也建议填写以便定位。 */
  readonly layerId?: string
  /** 建网格时 Selection 的 revision；`document-selection` 空间下必填。 */
  readonly selectionRevision?: string
  /** 坐标空间，见模块注释。 */
  readonly space: LocalWarpSpace
  /** 网格矩形（源资产像素或文档像素）。 */
  readonly bounds: LocalWarpRect
  /** 网格列数（`columns - 1` = 列分段数）。 */
  readonly columns: number
  /** 网格行数（`rows - 1` = 行分段数）。 */
  readonly rows: number
  /** 控制点，数量必须严格等于 `columns * rows`，且 (column,row) 全覆盖。 */
  readonly controlPoints: readonly LocalWarpControlPoint[]
  /** 插值算法；WARP-01 只允许 `bilinear-grid`。 */
  readonly interpolation: LocalWarpInterpolation
  /** 网格边界模式。 */
  readonly edgeMode: LocalWarpEdgeMode
  /** 受影响区域边界语义。 */
  readonly influence: LocalWarpInfluence
  /** 预览质量：只影响计算质量，不改变几何结果。 */
  readonly previewQuality: LocalWarpQuality
  /** 渲染质量：只影响计算质量，不改变几何结果。 */
  readonly renderQuality: LocalWarpQuality
  /** 限定影响范围的 Mask 资产。 */
  readonly maskAssetId?: string
  /**
   * 限定影响范围的选区定义。
   *
   * 故意用 `unknown`：Selection 的向量定义内部使用归一化坐标（0–1），与 Warp 的像素空间
   * 不同，跨空间换算属于选区模块与 Processor 的职责，Warp 契约只搬运不解释。
   * Processor 侧必须校验 `kind` 后自行规范化。
   */
  readonly selectionDefinition?: unknown
  /** 进入编辑时的文档/资源 baseline revision（用于冲突检测）。 */
  readonly baseRevision: string
  /** 网格本身的修订号；控制点每次变化 +1，用于异步结果丢弃。 */
  readonly warpRevision: number
  /** 算法版本（`WARP_ALGORITHM_VERSION`）。 */
  readonly algorithmVersion: number
  /** 能力标识。 */
  readonly capabilities: LocalWarpCapabilities
}

/** 校验错误码（结构化，不抛裸字符串）。 */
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

/** 单条结构化校验错误。 */
export interface LocalWarpError {
  readonly code: LocalWarpErrorCode
  /** 出错字段路径（如 `controlPoints[3].position.x`）。 */
  readonly path: string
  /** 中文可读说明（UI 可直接展示）。 */
  readonly message: string
}

/** 校验结果：`ok` 时 `value` 为通过校验的同一对象引用（只读）。 */
export type LocalWarpValidationResult =
  | { readonly ok: true; readonly value: LocalWarpDefinition }
  | { readonly ok: false; readonly errors: readonly LocalWarpError[] }

/** 单个网格节点（拓扑推导结果）。 */
export interface LocalWarpGridNode {
  /**
   * 拓扑节点 ID：`grid:${column}:${row}`，只由 (column,row) 决定，便于跨定义对比。
   * 注意它与 `controlPoints[].id` 是两套命名：控制点 ID 由创建方生成且稳定，
   * 拓扑节点 ID 只用于描述网格结构。
   */
  readonly id: string
  readonly column: number
  readonly row: number
  /** 规则网格下的理论源坐标（不受控制点 source 覆盖影响）。 */
  readonly source: LocalWarpPoint
}

/** 网格拓扑推导结果（columns × rows，行优先）。 */
export interface LocalWarpGridTopology {
  readonly space: LocalWarpSpace
  readonly bounds: LocalWarpRect
  readonly columns: number
  readonly rows: number
  /** 列分段数 `columns - 1`。 */
  readonly columnSegments: number
  /** 行分段数 `rows - 1`。 */
  readonly rowSegments: number
  /** 单行宽度（`bounds.width / columnSegments`）。 */
  readonly cellWidth: number
  /** 单行高度（`bounds.height / rowSegments`）。 */
  readonly cellHeight: number
  /** `columns * rows` 个节点，行优先：index = row * columns + column。 */
  readonly nodes: readonly LocalWarpGridNode[]
}

/** 受影响区域：源 bounds ∪ 目标 bounds。 */
export interface LocalWarpAffectedArea {
  readonly space: LocalWarpSpace
  /** 源网格矩形（静止几何）。 */
  readonly sourceBounds: LocalWarpRect
  /** 控制点当前坐标的轴对齐包围盒。 */
  readonly targetBounds: LocalWarpRect
  /** 两者并集，未做任何限形（未与 Mask/资产矩形求交）。 */
  readonly bounds: LocalWarpRect
  /** 并集是否触及源资产矩形之外（需要越界策略）。 */
  readonly exceedsSource: boolean
}