/**
 * 对象贴图的 Processor 输入契约（TEX-01 接线）。
 *
 * 与 `local-warp-types.ts` 同一思路：Processor 只拿渲染所需的几何子集，
 * 身份与 revision 字段留在 Core 契约里由调用方校验，避免 ABI 随契约增字段而漂移。
 */

import type { ProcessorSource } from '../processor/types.js'

/** 平面贴图参数（目标空间）。 */
export interface TexturePlaneProcessor {
  readonly offset: { readonly x: number; readonly y: number }
  readonly scale: { readonly x: number; readonly y: number }
  readonly rotation: number
}

/** 四角透视参数（顺序：左上 → 右上 → 右下 → 左下）。 */
export interface TextureQuadProcessor {
  readonly topLeft: { readonly x: number; readonly y: number }
  readonly topRight: { readonly x: number; readonly y: number }
  readonly bottomRight: { readonly x: number; readonly y: number }
  readonly bottomLeft: { readonly x: number; readonly y: number }
}

/** 与 Rust `TextureGeometry` 的 JSON 形状一致（`mode` 判别字段）。 */
export type TextureGeometryProcessor =
  | { readonly mode: 'plane'; readonly plane: TexturePlaneProcessor }
  | { readonly mode: 'quad'; readonly quad: TextureQuadProcessor }

export interface TextureCompositeInput {
  /** 主体（被贴图的图层）。 */
  readonly source: ProcessorSource
  /** 纹理像素。 */
  readonly texture: ProcessorSource
  /** 纹理像素尺寸；必须与真实纹理一致，否则 Rust 侧拒绝。 */
  readonly textureSize: { readonly width: number; readonly height: number }
  readonly geometry: TextureGeometryProcessor
  /** 可选遮挡：Alpha 决定贴图可见度。 */
  readonly mask?: ProcessorSource
  /** 0–1。 */
  readonly opacity: number
  readonly blendMode: 'normal' | 'multiply'
}

/** Rust `texture_capabilities` 的响应。 */
export interface RustTextureCapabilities {
  readonly algorithm: string
  readonly algorithmVersion: number
  readonly protocolVersion: number
  readonly maxDimension: number
  readonly projections: readonly string[]
  readonly blendModes: readonly string[]
  readonly errorCodes: readonly string[]
}
