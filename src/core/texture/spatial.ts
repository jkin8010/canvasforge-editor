/**
 * 贴图的空间辅助数据（E7.3）。
 *
 * ## 为什么要单列一层
 *
 * 贴图默认把纹理贴到**平面**上。但主体常常是曲面（人像面部、圆柱、衣褶），
 * 单靠几何网格要用户手动画几十个控制点才能贴合。
 *
 * 深度图 / 法线图 / 置信度图的作用是：**把"哪里往前凸、哪里往后凹"告诉投影**，
 * 让平面贴图自动贴合起伏，用户只需要微调。
 *
 * ## 关键约束（来自 E7.3 验收口径）
 *
 * 1. **深度语义必须显式**：`relative`（相对深度，只有大小关系）与 `metric`
 *    （带真实单位）不可混用；拿相对深度当米制会得到错误的透视强度。
 * 2. **单位必须写明**：`metric` 深度缺少单位时拒绝，而不是默认成米。
 * 3. **相机参数可选但影响正确性**：没有焦距时只能做近似投影，必须有明确的降级行为。
 * 4. **置信度缺失 ≠ 可以乱来**：低置信度区域应当**退化为平面**，而不是把噪声放大成几何。
 *
 * ## 不做什么
 *
 * 单张深度图**不是**三维重建。E7.3 只做"辅助投影"，不承诺正确遮挡关系、
 * 不生成背面的几何，也不做多视图融合。
 */

import type { LocalWarpPoint } from '../warp/types.js'

/** 深度的语义：相对还是带单位。 */
export type DepthKind = 'relative' | 'metric'

/** 度量深度的单位。`relative` 时忽略。 */
export type DepthUnit = 'm' | 'cm' | 'mm'

/** 空间辅助数据的来源与语义。 */
export interface TextureSpatialData {
  /** 深度资产（灰度图：亮 = 近）。缺省表示没有深度信息。 */
  readonly depthAssetId?: string
  readonly depthRevision?: string
  readonly kind: DepthKind
  /** 仅 `metric` 必填；`relative` 时必须为 `undefined`。 */
  readonly unit?: DepthUnit
  /** 法线资产（RGB 编码 XYZ）；可选。 */
  readonly normalAssetId?: string
  readonly normalRevision?: string
  /** 置信度资产（灰度图）；可选。低于 `minConfidence` 的区域退化为平面。 */
  readonly confidenceAssetId?: string
  readonly confidenceRevision?: string
  /**
   * 深度影响强度（0–1）。
   *
   * 1 = 完全按深度起伏；0 = 退化为平面。用户可据此"减弱"效果，
   * 因为 AI 深度常常过度起伏。
   */
  readonly depthStrength: number
  /** 低于该置信度的像素按平面处理。缺省 0（不额外限制）。 */
  readonly minConfidence?: number
  /**
   * 相机焦距（像素）。给出时可做更接近真实透视的采样；
   * 缺省则退化为**正交近似**（深度只影响缩放，不影响位移方向）。
   */
  readonly focalLength?: number
}

/** 空间数据校验错误码。 */
export type SpatialDataErrorCode =
  | 'missing-depth-asset'
  | 'missing-depth-kind'
  | 'metric-depth-needs-unit'
  | 'relative-depth-has-unit'
  | 'invalid-depth-strength'
  | 'invalid-confidence-range'
  | 'invalid-focal-length'

export interface SpatialDataValidation {
  readonly ok: boolean
  readonly code?: SpatialDataErrorCode
  readonly message?: string
}

/**
 * 校验空间辅助数据。
 *
 * 只校验**语义自洽性**（单位/范围），不校验资产是否存在——
 * 资产存在性是宿主职责（它才知道当前文档里有什么）。
 */
export function validateSpatialData(data: TextureSpatialData | undefined): SpatialDataValidation {
  if (!data) return { ok: true }

  // 有 kind 就必须有实际深度资产，否则说明调用方漏了绑定。
  if (data.kind && !data.depthAssetId) {
    return { ok: false, code: 'missing-depth-asset', message: '声明了深度类型但缺少深度资产。' }
  }
  if (data.depthAssetId && !data.kind) {
    return { ok: false, code: 'missing-depth-kind', message: '提供了深度资产但未声明深度类型。' }
  }
  if (data.kind === 'metric' && !data.unit) {
    // 度量深度没有单位无法换算透视强度；默认成米会静默产出错误几何。
    return { ok: false, code: 'metric-depth-needs-unit', message: '度量深度必须指定单位。' }
  }
  if (data.kind === 'relative' && data.unit) {
    return { ok: false, code: 'relative-depth-has-unit', message: '相对深度不应带单位。' }
  }
  if (!Number.isFinite(data.depthStrength) || data.depthStrength < 0 || data.depthStrength > 1) {
    return { ok: false, code: 'invalid-depth-strength', message: '深度强度必须在 0–1 之间。' }
  }
  if (data.minConfidence !== undefined
    && (!Number.isFinite(data.minConfidence) || data.minConfidence < 0 || data.minConfidence > 1)) {
    return { ok: false, code: 'invalid-confidence-range', message: '置信度下限必须在 0–1 之间。' }
  }
  if (data.focalLength !== undefined && (!Number.isFinite(data.focalLength) || data.focalLength <= 0)) {
    return { ok: false, code: 'invalid-focal-length', message: '焦距必须是正有限数。' }
  }
  return { ok: true }
}

/** 空间数据是否真的会影响投影（全部缺省时投影等价于普通平面贴图）。 */
export function hasSpatialEffect(data: TextureSpatialData | undefined): boolean {
  if (!data) return false
  if (!data.depthAssetId) return false
  return data.depthStrength > 0
}

/**
 * 计算某个归一化位置的**深度缩放系数**。
 *
 * @param depth 该点的归一化深度（0 = 最远，1 = 最近）。
 * @param strength 用户设定的强度（0–1）。
 * @returns 纹理坐标的缩放系数：深度越近，纹理放大（模拟靠近相机的投影）。
 *
 * 采用线性映射而非真实光学公式：AI 深度本身尺度不可靠，
 * 用线性系数能让"深度强度"滑杆的行为可预期，用户调多少就看到多少。
 */
export function depthScaleAt(depth: number, strength: number): number {
  const clampedDepth = Math.min(1, Math.max(0, depth))
  const clampedStrength = Math.min(1, Math.max(0, strength))
  // depth=0.5 为中性（系数 1）；近处放大、远处缩小。
  return 1 + (clampedDepth - 0.5) * clampedStrength
}

/**
 * 置信度是否足以采用深度。
 *
 * 低置信度区域**必须**退化为平面：否则噪声会被放大成假的起伏，
 * 用户既无法解释也无法修正。
 */
export function isConfidenceSufficient(confidence: number, minimum: number | undefined): boolean {
  if (minimum === undefined) return true
  if (!Number.isFinite(confidence)) return false
  return confidence >= minimum
}

/** 把深度扰动应用到归一化纹理坐标（供采样使用）。 */
export function applyDepthDistortion(
  uv: LocalWarpPoint,
  depth: number,
  strength: number,
): LocalWarpPoint {
  const scale = depthScaleAt(depth, strength)
  if (scale === 1) return uv
  // 以纹理中心为缩放原点：中心保持不动，四周按深度扩张/收缩。
  return {
    x: 0.5 + (uv.x - 0.5) * scale,
    y: 0.5 + (uv.y - 0.5) * scale,
  }
}