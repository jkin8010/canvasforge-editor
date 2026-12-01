/**
 * MCP provider 契约：图像能力（抠图 / 蒙版细化）的提案式接口。
 *
 * 设计原则：
 * 1. 提案不改文档：provider 只产出 proposal（proposalId / previewAssetRef / summary），
 *    是否落到 EditorDocument 由调用方决定，避免"一次调用直接改画布"。
 * 2. 错误码稳定：调用方可以按字符串判断失败类型，不依赖异常文案。
 * 3. 只依赖 core / engine 的类型，不引入浏览器、React 或像素运行时。
 */

import type { DocumentPatch } from '../engine/types.js'

/** provider 未注入或不可用。 */
export const PROVIDER_UNAVAILABLE = 'PROVIDER_UNAVAILABLE'
/** provider 执行失败（抛错、超时、返回非法结构）。 */
export const PROVIDER_FAILED = 'PROVIDER_FAILED'
/** 提案 / 任务 id 不存在，或已被清理。 */
export const JOB_NOT_FOUND = 'JOB_NOT_FOUND'

export type ProviderErrorCode =
  | typeof PROVIDER_UNAVAILABLE
  | typeof PROVIDER_FAILED
  | typeof JOB_NOT_FOUND

/** 画布摘要：provider 只需要尺寸，不需要像素。 */
export interface ProviderCanvas {
  readonly width: number
  readonly height: number
}

/** 抠图请求：目标是"从哪些图层里取出主体"，由 provider 自己决定像素算法。 */
export interface CutoutInput {
  readonly documentId: string
  readonly documentRevision: number
  readonly canvas: ProviderCanvas
  readonly layerIds: readonly string[]
  /** 可选主体图层；不填由 provider 自行判定。 */
  readonly targetLayerId?: string
  /** 自然语言提示词，例如"去掉背景，保留人物"。 */
  readonly instruction?: string
}

/** 蒙版细化请求：对已有蒙版做边缘修正。 */
export interface MaskRefineInput {
  readonly documentId: string
  readonly documentRevision: number
  readonly canvas: ProviderCanvas
  /** 蒙版所属图层。 */
  readonly layerId: string
  /** 现有蒙版引用（资产 id 或 uri），不填表示按图层内容重新生成。 */
  readonly maskRef?: string
  readonly instruction?: string
}

/** 提案：provider 的产出，不是对文档的直接修改。 */
export interface ProviderProposal {
  readonly proposalId: string
  /** 预览资产引用（asset id / uri），没有预览时省略。 */
  readonly previewAssetRef?: string
  /** 给人或模型看的一句话摘要。 */
  readonly summary: string
  /** 可选：接受提案后应应用的补丁；provider 自己不改文档。 */
  readonly patches?: readonly DocumentPatch[]
}

export type CutoutResult = ProviderProposal
export type MaskRefineResult = ProviderProposal

/** 图像能力 provider。宿主按需注入，缺省时相关工具返回 PROVIDER_UNAVAILABLE。 */
export interface EditorImageProvider {
  cutout(input: CutoutInput): Promise<CutoutResult>
  maskRefine(input: MaskRefineInput): Promise<MaskRefineResult>
}
