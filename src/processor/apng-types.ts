import type { ProcessorSource } from './types.js'

/** E6-APNG-01：Rust `apng_info` 的结构化镜像（只读）。 */
export interface ApngInfoInput {
  readonly source: ProcessorSource
}

export interface ApngFrame {
  readonly index: number
  readonly sequenceNumber: number
  readonly width: number
  readonly height: number
  readonly xOffset: number
  readonly yOffset: number
  readonly delayNum: number
  readonly delayDen: number
  readonly delayMs: number
  readonly disposeOp: number
  readonly disposeOpName: string
  readonly blendOp: number
  readonly blendOpName: string
  readonly dataChunks: number
  readonly dataBytes: number
  readonly usesDefaultImage: boolean
}

export interface ApngInfoSuccess {
  readonly ok: true
  readonly animated: boolean
  readonly width: number
  readonly height: number
  readonly loopCount: number
  readonly numFrames: number
  readonly frames: readonly ApngFrame[]
  readonly diagnostics: readonly unknown[]
}

export interface ApngInfoError {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
  }
}

export type ApngInfoResult = ApngInfoSuccess | ApngInfoError
