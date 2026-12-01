import { describe, expect, it, vi } from 'vitest'

import { RustWasmImageProcessor, type ProcessorCapability, type ProcessorSource, type RustWasmProcessorBackend } from '../../src/processor/index.js'
import type { ImageMetadataSuccess } from '../../src/processor/image-metadata-types.js'
import type { PngMetadataSuccess } from '../../src/processor/png-metadata-types.js'
import { imageMetadataErrorCode, summarizeImageMetadata } from '../../src/react/image-metadata.js'

/** E5-METADATA-02：PNG/JPEG 元信息映射 + image-metadata capability。 */

const source: ProcessorSource = {
  blob: new Blob(['jpeg'], { type: 'image/jpeg' }),
  width: 64,
  height: 48,
  mimeType: 'image/jpeg',
}

const exif = {
  byteOrder: 'II',
  ifd0: [
    { tag: 0x010F, tagHex: '0x010F', name: 'Make', fieldType: 2, typeName: 'ASCII', count: 5, value: 'CanvasForge', formatted: 'CanvasForge' },
    { tag: 0x0112, tagHex: '0x0112', name: 'Orientation', fieldType: 3, typeName: 'SHORT', count: 1, value: [1], formatted: 'Normal' },
    { tag: 0x8769, tagHex: '0x8769', name: 'ExifOffset', fieldType: 4, typeName: 'LONG', count: 1, value: [148], formatted: '148', pointer: 'exif' as const },
  ],
  exif: [
    { tag: 0x829A, tagHex: '0x829A', name: 'ExposureTime', fieldType: 5, typeName: 'RATIONAL', count: 1, value: [0.008], formatted: '1/125 (0.0080)' },
    { tag: 0xA005, tagHex: '0xA005', name: 'InteropOffset', fieldType: 4, typeName: 'LONG', count: 1, value: [42], formatted: '42' },
  ],
  gps: [
    { tag: 0x0001, tagHex: '0x0001', name: 'GPSLatitudeRef', fieldType: 2, typeName: 'ASCII', count: 2, value: 'N', formatted: 'N' },
    // Codex P2：0x8769 出现在 GPS IFD 时不是 Exif 指针，必须可见（进未知折叠）。
    { tag: 0x8769, tagHex: '0x8769', name: 'UnknownTag', fieldType: 4, typeName: 'LONG', count: 1, value: [148], formatted: '148' },
    { tag: 0xC7A1, tagHex: '0xC7A1', name: 'UnknownTag', fieldType: 2, typeName: 'ASCII', count: 7, value: 'custom', formatted: 'custom' },
  ],
}

function jpegSuccess(): ImageMetadataSuccess {
  return {
    ok: true,
    format: 'jpeg',
    width: 64,
    height: 48,
    jpegSegments: [
      { marker: 'APP0', code: 'E0', offset: 2, length: 18, description: 'JFIF' },
      { marker: 'APP1', code: 'E1', offset: 22, length: 500, description: 'Exif' },
    ],
    exif,
    diagnostics: [],
  }
}

const pngSuccess = {
  ok: true as const,
  width: 120,
  height: 100,
  bitDepth: 8,
  colorType: 6,
  colorTypeName: 'rgba',
  chunks: [{ type: 'IHDR', length: 13, offset: 8, crc: 1, valid: true, safeToCopy: false, critical: true }],
  text: [{ keyword: 'Author', text: 'CanvasForge', chunkType: 'tEXt' }],
  gamma: 0.45455,
  unknownChunks: [],
  crcValid: true,
} satisfies PngMetadataSuccess

describe('summarizeImageMetadata', () => {
  it('maps JPEG segments, Exif groups and localized label keys', () => {
    const summary = summarizeImageMetadata(jpegSuccess())
    expect(summary.format).toBe('jpeg')
    expect(summary.width).toBe(64)
    expect(summary.jpegSegments.map((segment) => segment.marker)).toEqual(['APP0', 'APP1'])
    expect(summary.exifRows.map((row) => row.tagHex)).toEqual(['0x010F', '0x0112', '0x8769', '0x829A', '0xA005', '0x0001', '0x8769', '0xC7A1'])
    expect(summary.exifRows[0]?.labelKey).toContain('imageMetadata.fields.make')
    expect(summary.exifRows[3]?.ifd).toBe('exif')
    expect(summary.exifRows[5]?.ifd).toBe('gps')
    // 正确 IFD 的 Exif 指针带 pointer 元数据（UI 不展示为普通字段）。
    const pointerRow = summary.exifRows[2]!
    expect(pointerRow.pointer).toBe('exif')
    expect(pointerRow.isUnknown).toBe(false)
    // 错误 IFD 的 0x8769（GPS）不是指针：不得被隐藏，应作为未知标签折叠。
    const misplaced = summary.exifRows[6]!
    expect(misplaced.pointer).toBeUndefined()
    expect(misplaced.isUnknown).toBe(true)
    // Interop 指针解析器未读取 Interop IFD ⇒ 保留为可见标准字段，不隐藏。
    const interop = summary.exifRows[4]!
    expect(interop.pointer).toBeUndefined()
    expect(interop.isUnknown).toBe(false)
    const unknownRow = summary.exifRows[7]!
    expect(unknownRow.isUnknown).toBe(true)
    expect(unknownRow.labelKey).toBe('')
  })

  it('keeps PNG chunk summary and passes diagnostics/errors through', () => {
    const summary = summarizeImageMetadata({
      ...jpegSuccess(),
      format: 'png',
      jpegSegments: [],
      exif: undefined,
      diagnostics: [{ code: 'EXIF_TRUNCATED', severity: 'error', message: 'truncated' }],
      png: pngSuccess,
      chunks: pngSuccess.chunks,
      crcValid: true,
    })
    expect(summary.png?.textRows[0]?.value).toBe('Author: CanvasForge')
    expect(summary.png?.crcValid).toBe(true)
    expect(summary.diagnostics[0]?.code).toBe('EXIF_TRUNCATED')
    expect(imageMetadataErrorCode({ ok: false, error: { code: 'INVALID_SIGNATURE', message: 'bad' } })).toBe('INVALID_SIGNATURE')
    expect(imageMetadataErrorCode(jpegSuccess())).toBeUndefined()
  })
})

describe('ImageProcessor image-metadata capability', () => {
  function backend(capabilities: ProcessorCapability[]): RustWasmProcessorBackend {
    return {
      version: 'test',
      capabilities: new Set(capabilities),
      initialize: vi.fn(),
      process: vi.fn(async () => ({
        assetId: 'meta', blob: new Blob(['{}'], { type: 'application/json' }), width: 64, height: 48, mimeType: 'application/json',
      })),
      export: vi.fn(async () => new Blob()),
      dispose: vi.fn(),
    }
  }

  it('rejects missing capability and parses unified JSON when present', async () => {
    const unsupported = new RustWasmImageProcessor(backend(['png-metadata']))
    await unsupported.initialize()
    await expect(unsupported.imageMetadata!({ source })).rejects.toMatchObject({ code: 'UNSUPPORTED', capability: 'image-metadata' })

    const model = backend(['image-metadata'])
    ;(model.process as ReturnType<typeof vi.fn>).mockResolvedValue({
      assetId: 'meta',
      blob: new Blob([JSON.stringify(jpegSuccess())], { type: 'application/json' }),
      width: 64,
      height: 48,
      mimeType: 'application/json',
    })
    const supported = new RustWasmImageProcessor(model)
    await supported.initialize()
    const result = await supported.imageMetadata!({ source })
    expect(result).toMatchObject({ ok: true, format: 'jpeg', width: 64 })
  })
})
