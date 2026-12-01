/** VIDEO-05：流式 APNG 编码会话。 */
export interface ApngEncodeCanvas {
  readonly width: number
  readonly height: number
}

export interface ApngEncodeBeginInput {
  readonly canvas: ApngEncodeCanvas
  readonly loopCount?: number
  readonly frameCount: number
}

export interface ApngEncodeAddFrameInput {
  readonly sessionId: number
  readonly pngBase64: string
  readonly durationMs: number
}

export interface ApngEncodeSessionInput {
  readonly sessionId: number
}

export interface ApngStreamError {
  readonly ok: false
  readonly error: { readonly code: string; readonly message: string }
}

export interface ApngEncodeBeginSuccess {
  readonly ok: true
  readonly sessionId: number
  readonly frameCount: number
  readonly canvas: ApngEncodeCanvas
  readonly loopCount: number
}

export interface ApngEncodeAddSuccess {
  readonly ok: true
  readonly added: number
  readonly frameCount: number
  readonly totalDurationMs: number
}

export interface ApngEncodeFinishSuccess {
  readonly ok: true
  readonly blob: Blob
  readonly frameCount: number
  readonly canvas: ApngEncodeCanvas
  readonly loopCount: number
  readonly totalDurationMs: number
}

export interface ApngEncodeCancelSuccess {
  readonly ok: true
  readonly cancelled: boolean
}

export type ApngEncodeBeginResult = ApngEncodeBeginSuccess | ApngStreamError
export type ApngEncodeAddResult = ApngEncodeAddSuccess | ApngStreamError
export type ApngEncodeFinishResult = ApngEncodeFinishSuccess | ApngStreamError
export type ApngEncodeCancelResult = ApngEncodeCancelSuccess | ApngStreamError
