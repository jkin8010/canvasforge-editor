import type { ProcessorSource } from './types.js'

/** E6-APNG-02：Rust `apng_frames` 解码/合成结果。 */
export interface ApngFramesInput {
  readonly source: ProcessorSource
}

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

export interface ApngCanvasSize {
  readonly width: number
  readonly height: number
}

export interface ApngFramesSuccess {
  readonly ok: true
  readonly animated: boolean
  readonly canvas: ApngCanvasSize
  readonly loopCount: number
  readonly totalDurationMs: number
  readonly frames: readonly ApngDecodedFrame[]
}

export interface ApngFramesError {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
  }
}

export type ApngFramesResult = ApngFramesSuccess | ApngFramesError

export function apngFrameDataUrl(frame: Pick<ApngDecodedFrame, 'pngBase64'>): string {
  return `data:image/png;base64,${frame.pngBase64}`
}
