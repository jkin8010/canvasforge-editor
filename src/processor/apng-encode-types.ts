/** VIDEO-01：帧序列 → APNG 编码。 */
export interface ApngEncodeCanvas {
  readonly width: number
  readonly height: number
}

export interface ApngEncodeFrame {
  readonly pngBase64: string
  readonly durationMs: number
}

export interface ApngEncodeInput {
  readonly canvas: ApngEncodeCanvas
  readonly loopCount?: number
  readonly frames: readonly ApngEncodeFrame[]
}

export interface ApngEncodeSuccess {
  readonly ok: true
  readonly blob: Blob
  readonly frameCount: number
  readonly canvas: ApngEncodeCanvas
  readonly loopCount: number
  readonly totalDurationMs: number
}

export interface ApngEncodeError {
  readonly ok: false
  readonly error: { readonly code: string; readonly message: string }
}

export type ApngEncodeResult = ApngEncodeSuccess | ApngEncodeError
