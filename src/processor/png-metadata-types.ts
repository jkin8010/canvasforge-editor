import type { ProcessorSource } from './types.js'

/** E5-PNGMETA-01：Rust `png_metadata` 的结构化 JSON 镜像（只读展示用）。 */
export interface PngMetadataInput {
  readonly source: ProcessorSource
}

export interface PngMetadataChunk {
  readonly type: string
  readonly length: number
  readonly offset: number
  readonly crc: number
  readonly valid: boolean
  readonly safeToCopy: boolean
  readonly critical: boolean
}

export interface PngMetadataText {
  readonly keyword: string
  readonly text: string
  readonly chunkType: string
}

export interface PngMetadataPhys {
  readonly x: number
  readonly y: number
  readonly unit: number
}

export interface PngMetadataSrgb {
  readonly intent: number
}

export interface PngMetadataIccp {
  readonly name: string
  readonly length: number
  readonly hash: string
}

export interface PngMetadataExif {
  readonly length: number
}

export interface PngMetadataTime {
  readonly year: number
  readonly month: number
  readonly day: number
  readonly hour: number
  readonly minute: number
  readonly second: number
}

export interface PngMetadataSuccess {
  readonly ok: true
  readonly width: number
  readonly height: number
  /** IHDR bit depth (1/2/4/8/16). */
  readonly bitDepth: number
  /** IHDR color type (0/2/3/4/6). */
  readonly colorType: number
  readonly colorTypeName: string
  readonly chunks: readonly PngMetadataChunk[]
  readonly text: readonly PngMetadataText[]
  readonly gamma?: number | null
  readonly chromaticities?: Readonly<Record<string, number>> | null
  readonly srgb?: PngMetadataSrgb | null
  readonly phys?: PngMetadataPhys | null
  readonly time?: PngMetadataTime | null
  readonly iccp?: PngMetadataIccp | null
  readonly exif?: PngMetadataExif | null
  readonly background?: unknown
  readonly unknownChunks: readonly PngMetadataChunk[]
  readonly crcValid: boolean
}

export interface PngMetadataError {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
    readonly chunk?: string
  }
}

export type PngMetadataResult = PngMetadataSuccess | PngMetadataError
