import type {
  ExifData,
  ExifField,
  ImageMetadataResult,
  ImageMetadataSuccess,
} from '../processor/image-metadata-types.js'
import { summarizePngMetadata, type PngMetadataSummary } from './png-metadata.js'

/** E5-METADATA-02：统一图片元信息（PNG chunks / JPEG 段 / Exif-TIFF）→ 面板行。 */
export interface ImageMetadataExifRow {
  readonly ifd: 'ifd0' | 'exif' | 'gps'
  readonly tagHex: string
  readonly name: string
  readonly typeName: string
  readonly labelKey: string
  readonly formatted: string
  readonly pointer?: 'exif' | 'gps' | 'interop'
  readonly isUnknown: boolean
}

export interface ImageMetadataJpegRow {
  readonly marker: string
  readonly code: string
  readonly description: string
}

export interface ImageMetadataDiagnosticRow {
  readonly code: string
  readonly severity: string
  readonly message: string
  readonly ifd?: string
}

export interface ImageMetadataSummary {
  readonly format: string
  readonly width: number
  readonly height: number
  readonly crcValid?: boolean
  readonly png?: PngMetadataSummary
  readonly jpegSegments: readonly ImageMetadataJpegRow[]
  readonly exifRows: readonly ImageMetadataExifRow[]
  readonly diagnostics: readonly ImageMetadataDiagnosticRow[]
}

const EXIF_LABEL_KEYS: Readonly<Record<string, string>> = {
  '0x010F': 'panel.canvasforge.builtin.properties.imageMetadata.fields.make',
  '0x0110': 'panel.canvasforge.builtin.properties.imageMetadata.fields.model',
  '0x0112': 'panel.canvasforge.builtin.properties.imageMetadata.fields.orientation',
  '0x0131': 'panel.canvasforge.builtin.properties.imageMetadata.fields.software',
  '0x0132': 'panel.canvasforge.builtin.properties.imageMetadata.fields.dateTime',
  '0x829A': 'panel.canvasforge.builtin.properties.imageMetadata.fields.exposureTime',
  '0x829D': 'panel.canvasforge.builtin.properties.imageMetadata.fields.fNumber',
  '0x8827': 'panel.canvasforge.builtin.properties.imageMetadata.fields.iso',
  '0x9003': 'panel.canvasforge.builtin.properties.imageMetadata.fields.dateTimeOriginal',
  '0xA001': 'panel.canvasforge.builtin.properties.imageMetadata.fields.colorSpace',
  '0xA002': 'panel.canvasforge.builtin.properties.imageMetadata.fields.pixelWidth',
  '0xA003': 'panel.canvasforge.builtin.properties.imageMetadata.fields.pixelHeight',
  '0xA434': 'panel.canvasforge.builtin.properties.imageMetadata.fields.lensModel',
  '0x0001': 'panel.canvasforge.builtin.properties.imageMetadata.fields.gpsLatitudeRef',
  '0x0002': 'panel.canvasforge.builtin.properties.imageMetadata.fields.gpsLatitude',
  '0x0003': 'panel.canvasforge.builtin.properties.imageMetadata.fields.gpsLongitudeRef',
  '0x0004': 'panel.canvasforge.builtin.properties.imageMetadata.fields.gpsLongitude',
  '0x0005': 'panel.canvasforge.builtin.properties.imageMetadata.fields.gpsAltitudeRef',
  '0x0006': 'panel.canvasforge.builtin.properties.imageMetadata.fields.gpsAltitude',
  '0x001D': 'panel.canvasforge.builtin.properties.imageMetadata.fields.gpsDateStamp',
  '0x011A': 'panel.canvasforge.builtin.properties.imageMetadata.fields.xResolution',
  '0x011B': 'panel.canvasforge.builtin.properties.imageMetadata.fields.yResolution',
  '0x0128': 'panel.canvasforge.builtin.properties.imageMetadata.fields.resolutionUnit',
  '0x013B': 'panel.canvasforge.builtin.properties.imageMetadata.fields.artist',
  '0x8298': 'panel.canvasforge.builtin.properties.imageMetadata.fields.copyright',
  '0x8822': 'panel.canvasforge.builtin.properties.imageMetadata.fields.exposureProgram',
  '0x9000': 'panel.canvasforge.builtin.properties.imageMetadata.fields.exifVersion',
  '0x9101': 'panel.canvasforge.builtin.properties.imageMetadata.fields.componentsConfiguration',
  '0x9102': 'panel.canvasforge.builtin.properties.imageMetadata.fields.compressedBitsPerPixel',
  '0x9201': 'panel.canvasforge.builtin.properties.imageMetadata.fields.shutterSpeed',
  '0x9202': 'panel.canvasforge.builtin.properties.imageMetadata.fields.aperture',
  '0x9203': 'panel.canvasforge.builtin.properties.imageMetadata.fields.brightness',
  '0x9204': 'panel.canvasforge.builtin.properties.imageMetadata.fields.exposureBias',
  '0x9205': 'panel.canvasforge.builtin.properties.imageMetadata.fields.maxAperture',
  '0x9206': 'panel.canvasforge.builtin.properties.imageMetadata.fields.subjectDistance',
  '0x9207': 'panel.canvasforge.builtin.properties.imageMetadata.fields.meteringMode',
  '0x9208': 'panel.canvasforge.builtin.properties.imageMetadata.fields.lightSource',
  '0x9209': 'panel.canvasforge.builtin.properties.imageMetadata.fields.flash',
  '0x920A': 'panel.canvasforge.builtin.properties.imageMetadata.fields.focalLength',
  '0x927C': 'panel.canvasforge.builtin.properties.imageMetadata.fields.makerNote',
  '0x9286': 'panel.canvasforge.builtin.properties.imageMetadata.fields.userComment',
  '0x9290': 'panel.canvasforge.builtin.properties.imageMetadata.fields.subSecTime',
  '0x9291': 'panel.canvasforge.builtin.properties.imageMetadata.fields.subSecTimeOriginal',
  '0x9292': 'panel.canvasforge.builtin.properties.imageMetadata.fields.subSecTimeDigitized',
  '0xA000': 'panel.canvasforge.builtin.properties.imageMetadata.fields.flashpixVersion',
  '0xA20E': 'panel.canvasforge.builtin.properties.imageMetadata.fields.focalPlaneXResolution',
  '0xA20F': 'panel.canvasforge.builtin.properties.imageMetadata.fields.focalPlaneYResolution',
  '0xA210': 'panel.canvasforge.builtin.properties.imageMetadata.fields.focalPlaneResolutionUnit',
  '0xA217': 'panel.canvasforge.builtin.properties.imageMetadata.fields.sensingMethod',
  '0xA300': 'panel.canvasforge.builtin.properties.imageMetadata.fields.fileSource',
  '0xA301': 'panel.canvasforge.builtin.properties.imageMetadata.fields.sceneType',
  '0xA401': 'panel.canvasforge.builtin.properties.imageMetadata.fields.customRendered',
  '0xA402': 'panel.canvasforge.builtin.properties.imageMetadata.fields.exposureMode',
  '0xA403': 'panel.canvasforge.builtin.properties.imageMetadata.fields.whiteBalance',
  '0xA404': 'panel.canvasforge.builtin.properties.imageMetadata.fields.digitalZoomRatio',
  '0xA405': 'panel.canvasforge.builtin.properties.imageMetadata.fields.focalLength35mm',
  '0xA406': 'panel.canvasforge.builtin.properties.imageMetadata.fields.sceneCaptureType',
  '0xA407': 'panel.canvasforge.builtin.properties.imageMetadata.fields.gainControl',
  '0xA408': 'panel.canvasforge.builtin.properties.imageMetadata.fields.contrast',
  '0xA409': 'panel.canvasforge.builtin.properties.imageMetadata.fields.saturation',
  '0xA40A': 'panel.canvasforge.builtin.properties.imageMetadata.fields.sharpness',
  '0xA40C': 'panel.canvasforge.builtin.properties.imageMetadata.fields.subjectDistanceRange',
  '0xA420': 'panel.canvasforge.builtin.properties.imageMetadata.fields.imageUniqueID',
  '0xA430': 'panel.canvasforge.builtin.properties.imageMetadata.fields.ownerName',
  '0xA431': 'panel.canvasforge.builtin.properties.imageMetadata.fields.serialNumber',
  '0xA435': 'panel.canvasforge.builtin.properties.imageMetadata.fields.lensSerialNumber',
}

export function exifFieldLabelKey(field: Pick<ExifField, 'tagHex'>): string {
  return EXIF_LABEL_KEYS[field.tagHex] ?? ''
}

function flattenExif(ifd: 'ifd0' | 'exif' | 'gps', fields: readonly ExifField[]): ImageMetadataExifRow[] {
  return fields.map((field) => ({
    ifd,
    tagHex: field.tagHex,
    name: field.name,
    typeName: field.typeName,
    labelKey: exifFieldLabelKey(field),
    formatted: field.formatted,
    pointer: field.pointer,
    isUnknown: field.name === 'UnknownTag',
  }))
}

export function summarizeImageMetadata(result: ImageMetadataSuccess): ImageMetadataSummary {
  const png = result.png ? summarizePngMetadata(result.png) : undefined
  return {
    format: result.format,
    width: result.width,
    height: result.height,
    crcValid: result.crcValid ?? png?.crcValid,
    png,
    jpegSegments: (result.jpegSegments ?? []).map((segment) => ({
      marker: segment.marker,
      code: segment.code,
      description: segment.description ?? segment.marker,
    })),
    exifRows: result.exif
      ? [
          ...flattenExif('ifd0', (result.exif as ExifData).ifd0),
          ...flattenExif('exif', (result.exif as ExifData).exif),
          ...flattenExif('gps', (result.exif as ExifData).gps),
        ]
      : [],
    diagnostics: result.diagnostics.map((diagnostic) => ({
      code: diagnostic.code,
      severity: diagnostic.severity,
      message: diagnostic.message,
      ifd: diagnostic.ifd,
    })),
  }
}

export function imageMetadataErrorCode(result: ImageMetadataResult): string | undefined {
  return result.ok ? undefined : result.error.code
}
