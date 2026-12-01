import type { ProcessorSource } from './types.js'

/** E6-APNG-03：APNG 帧批量 Trim。 */
export interface ApngTrimOptions {
  readonly threshold: number
  readonly padding: number
  readonly anchor: 'top-left' | 'center'
}

export interface ApngTrimInput {
  readonly source: ProcessorSource
  readonly options: ApngTrimOptions
}

export interface ApngTrimCanvas {
  readonly width: number
  readonly height: number
}

export interface ApngTrimFrameInfo {
  readonly index: number
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly durationMs: number
}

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

export interface ApngTrimError {
  readonly ok: false
  readonly error: { readonly code: string; readonly message: string }
}

export type ApngTrimResult = ApngTrimSuccess | ApngTrimError
