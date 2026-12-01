/**
 * 对象贴图（Texture Draft）数据契约（TEX-01）。
 *
 * ## 定位
 *
 * 贴图把一张**纹理资产**按某种几何映射到主体的某个图层上。它是**非破坏性草稿**：
 * 源图层像素、纹理资产、几何参数分离保存；用户可继续编辑、撤销、取消或确认。
 * 确认后才生成一次文档事务，取消不污染主文档 —— 与 Mask/Local Warp 子会话同一套
 * 纪律（见 `scoped-history.md`）。
 *
 * ## 与整体 Transform 的关系（硬约束，与 Warp 一致）
 *
 * 贴图几何**不写进图层的 `transform.scaleX/scaleY`**：整体 Transform 是仿射，
 * 贴图是纹理到主体的**投影映射**，语义不同。合成顺序固定为
 *
 *   文档坐标 = 图层Transform( 贴图投影( 纹理坐标 ) )
 *
 * 即先在纹理坐标里做投影，再随图层整体变换。
 *
 * ## 两种几何模式
 *
 * - `plane`：平面贴图。纹理按 `scale`/`offset`/`rotation` 平铺到目标矩形。
 *   最常用、最可预期，作为第一版默认。
 * - `quad`：四角透视。给出纹理四角在目标空间的位置，用**单应（homography）**
 *   做透视校正。四角凸/凹必须明确校验，退化四边形拒绝（不静默产出黑块）。
 * - `mesh`：二维网格投影（E7.2）。把纹理切成 `columns × rows` 网格，逐顶点给出目标位置，
 *   单元内用**双线性**映射。四角/平面只能表达平面到平面的映射，曲面（楼梯、圆柱、
 *   布料褶皱）必须靠网格表达。
 *
 * ## 与 Local Warp 的区别
 *
 * `mesh` 贴的是**另一张纹理**（原图层保留，纹理叠上去）；Local Warp 扭曲的是**图层自身的像素**。
 * 两者共用网格几何与采样思路，但数据与出口不同，不要合并。
 *
 * ## 不做什么
 *
 * 不做 3D 深度、不做内容感知补像素。
 */

import type { LocalWarpPoint, LocalWarpRect } from '../warp/types.js'
import type { TextureSpatialData } from './spatial.js'

/** 贴图混合模式（第一版只支持正常覆盖与正片叠底）。 */
export type TextureBlendMode = 'normal' | 'multiply'

/** 纹理到主体的投影模式。 */
export type TextureProjectionMode = 'plane' | 'quad' | 'mesh'

/**
 * 网格投影的参数（E7.2）。
 *
 * 顶点按**行优先**存储：`points[row * columns + column]`，行 0 在纹理顶部。
 * 坐标在**目标空间**（与 quad 相同的图层空间），因此可以复用同一套预览换算。
 */
export interface TextureMeshTransform {
  readonly columns: number
  readonly rows: number
  /** 顶点数必须等于 `columns * rows`。 */
  readonly points: readonly LocalWarpPoint[]
}

/** 平面贴图的参数（纹理坐标空间 → 目标空间）。 */
export interface TexturePlaneTransform {
  /** 目标空间里纹理左上角的位置。 */
  readonly offset: LocalWarpPoint
  /** 纹理缩放（1 = 纹理原始像素尺寸映射到目标像素）。 */
  readonly scale: LocalWarpPoint
  /** 旋转角（弧度，绕纹理中心）。 */
  readonly rotation: number
}

/** 四角透视的参数：纹理四角在**目标空间**的位置。 */
export interface TextureQuad {
  /** 顺序固定：左上 → 右上 → 右下 → 左下（与 Warp 的单元四角一致）。 */
  readonly topLeft: LocalWarpPoint
  readonly topRight: LocalWarpPoint
  readonly bottomRight: LocalWarpPoint
  readonly bottomLeft: LocalWarpPoint
}

/** 贴图定义的完整契约。 */
export interface TextureDraftDefinition {
  /** 承载贴图的目标图层。 */
  readonly layerId: string
  /** 主体源资产（用于 Mask/遮挡判定与预览合成）。 */
  readonly sourceAssetId: string
  /** 源资产内容 revision，用于拒绝过期结果。 */
  readonly sourceRevision: string
  /** 纹理资产。 */
  readonly textureAssetId: string
  /** 纹理资产内容 revision。 */
  readonly textureRevision: string
  /** 纹理原始像素尺寸（纹理坐标空间的边）。 */
  readonly textureSize: { readonly width: number; readonly height: number }
  /** 目标图层在源资产像素空间的可见矩形。 */
  readonly bounds: LocalWarpRect
  /** 投影模式。 */
  readonly projection: TextureProjectionMode
  /** `plane` 模式的参数；`quad` 模式时为 `undefined`。 */
  readonly plane?: TexturePlaneTransform
  /** `quad` 模式的参数；非 `quad` 模式时为 `undefined`。 */
  readonly quad?: TextureQuad
  /** `mesh` 模式的参数；非 `mesh` 模式时为 `undefined`。 */
  readonly mesh?: TextureMeshTransform
  /**
   * 空间辅助数据（E7.3）：深度/法线/置信度。
   *
   * 缺省时投影等价于普通平面贴图。给出时按 `depthStrength` 让纹理贴合主体起伏。
   */
  readonly spatial?: TextureSpatialData
  /** 可选：主体遮挡 Mask（Alpha 决定纹理可见度）。 */
  readonly maskAssetId?: string
  /** 纹理不透明度（0–1），只影响显示与最终合成权重。 */
  readonly opacity: number
  /** 混合模式（第一版只支持覆盖与正片叠底）。 */
  readonly blendMode: TextureBlendMode
  /** 进入草稿时的文档 revision（确认前必须一致）。 */
  readonly baseRevision: string
  /** 草稿修订号；每次几何/参数变化 +1，用于丢弃迟到结果。 */
  readonly textureRevisionNumber: number
  /** 算法版本，供未来迁移。 */
  readonly algorithmVersion: number
}

/** 结构化的校验错误（fail closed，不抛裸字符串）。 */
export interface TextureValidationError {
  readonly code: TextureErrorCode
  readonly path: string
  readonly message: string
}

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

export interface TextureValidationResult {
  readonly ok: boolean
  readonly errors: readonly TextureValidationError[]
}

/** 贴图算法版本（几何语义变更时递增）。 */
export const TEXTURE_ALGORITHM_VERSION = 1

/** 支持的投影模式。 */
export const TEXTURE_PROJECTION_MODES: readonly TextureProjectionMode[] = ['plane', 'quad', 'mesh']

/** 网格行列上限（与局部网格变形一致，避免 UI/采样成本失控）。 */
export const TEXTURE_MESH_MAX_COLUMNS = 32
export const TEXTURE_MESH_MAX_ROWS = 32
export const TEXTURE_MESH_MIN_COLUMNS = 2
export const TEXTURE_MESH_MIN_ROWS = 2

/** 支持的混合模式。 */
export const TEXTURE_BLEND_MODES: readonly TextureBlendMode[] = ['normal', 'multiply']