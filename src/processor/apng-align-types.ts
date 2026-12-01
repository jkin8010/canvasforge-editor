import type { ProcessorSource } from './types.js'

/** APNG-D73-01：参考帧 + 固定锚点对齐（统一画布、非负 offset）。 */
export type ApngAlignMode = 'fixed-anchor' | 'preserve-motion'

export interface ApngAlignTarget {
  readonly x: number
  readonly y: number
}

export interface ApngAlignOptions {
  readonly referenceFrame: number
  readonly anchor: 'top-left' | 'center'
  /** 默认 fixed-anchor；preserve-motion 只做同一全局平移。 */
  readonly mode?: ApngAlignMode
  /** 新画布/源画布坐标的目标锚点；缺省=参考帧 bbox 锚点。 */
  readonly target?: ApngAlignTarget
}

export interface ApngAlignInput {
  readonly source: ProcessorSource
  readonly options: ApngAlignOptions
}

export interface ApngAlignCanvas {
  readonly width: number
  readonly height: number
}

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

export interface ApngAlignPoint {
  readonly x: number
  readonly y: number
}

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

export interface ApngAlignError {
  readonly ok: false
  readonly error: { readonly code: string; readonly message: string }
}

export type ApngAlignResult = ApngAlignSuccess | ApngAlignError
