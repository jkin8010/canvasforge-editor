import type { ProcessorSource } from './types.js'

/** E6-APNG-04：APNG 导出（loop 参数）。 */
export interface ApngExportInput {
  readonly source: ProcessorSource
  /** undefined = 保持原 loopCount；0 = 无限。 */
  readonly loopCount?: number
}

export interface ApngExportCanvas {
  readonly width: number
  readonly height: number
}

export interface ApngExportSuccess {
  readonly ok: true
  readonly changed: boolean
  readonly blob: Blob
  readonly frameCount: number
  readonly canvas: ApngExportCanvas
  readonly loopCount: number
  readonly totalDurationMs: number
}

export interface ApngExportError {
  readonly ok: false
  readonly error: { readonly code: string; readonly message: string }
}

export type ApngExportResult = ApngExportSuccess | ApngExportError
