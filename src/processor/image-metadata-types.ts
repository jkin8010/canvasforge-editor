import type { ProcessorSource } from './types.js'
import type { PngMetadataChunk, PngMetadataSuccess } from './png-metadata-types.js'

/** E5-METADATA-02：Rust `image_metadata` 统一结构（PNG / JPEG + Exif/TIFF）。 */
export interface ImageMetadataInput {
  readonly source: ProcessorSource
}

export interface ImageMetadataDiagnostic {
  readonly code: string
  readonly severity: 'info' | 'warning' | 'error'
  readonly message: string
  readonly ifd?: string
  readonly chunk?: string
}

export interface ExifField {
  readonly tag: number
  readonly tagHex: string
  readonly name: string
  readonly fieldType: number
  readonly typeName: string
  readonly count: number
  readonly value: unknown
  readonly formatted: string
  readonly pointer?: 'exif' | 'gps' | 'interop'
}

export interface ExifData {
  readonly byteOrder: string
  readonly ifd0: readonly ExifField[]
  readonly exif: readonly ExifField[]
  readonly gps: readonly ExifField[]
}

export interface JpegSegment {
  readonly marker: string
  readonly code: string
  readonly offset: number
  readonly length: number
  readonly description?: string
}

export interface ImageMetadataSuccess {
  readonly ok: true
  readonly format: 'png' | 'jpeg'
  readonly width: number
  readonly height: number
  readonly chunks?: readonly PngMetadataChunk[]
  readonly png?: PngMetadataSuccess
  readonly jpegSegments?: readonly JpegSegment[]
  readonly exif?: ExifData
  readonly crcValid?: boolean
  readonly diagnostics: readonly ImageMetadataDiagnostic[]
}

export interface ImageMetadataError {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
    readonly chunk?: string
  }
}

export type ImageMetadataResult = ImageMetadataSuccess | ImageMetadataError
