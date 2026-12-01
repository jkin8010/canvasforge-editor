import type { ProcessorSource } from './types.js'

/** E5-METADATA-04：PNG 元数据编辑写回（tEXt/gAMA/pHYs）。 */
export interface PngMetadataTextEdit {
  readonly op: 'set' | 'remove'
  readonly keyword: string
  readonly text?: string
}

export interface PngMetadataWriteSpec {
  readonly text?: readonly PngMetadataTextEdit[]
  readonly gamma?: number
  readonly phys?: {
    readonly x: number
    readonly y: number
    readonly unit: 0 | 1
  }
}

export interface PngMetadataWriteInput {
  readonly source: ProcessorSource
  readonly edits: PngMetadataWriteSpec
}

export interface PngMetadataWriteSuccess {
  readonly ok: true
  readonly blob: Blob
  readonly changed: boolean
}

export interface PngMetadataWriteError {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
  }
}

export type PngMetadataWriteResult = PngMetadataWriteSuccess | PngMetadataWriteError
