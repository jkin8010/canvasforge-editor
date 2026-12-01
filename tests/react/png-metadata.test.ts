import { describe, expect, it, vi } from 'vitest'

import { RustWasmImageProcessor, type ProcessorCapability, type ProcessorSource, type RustWasmProcessorBackend } from '../../src/processor/index.js'
import type { PngMetadataSuccess } from '../../src/processor/png-metadata-types.js'
import {
  PngMetadataRequestGuard,
  pngMetadataErrorCode,
  summarizePngMetadata,
} from '../../src/react/png-metadata.js'

/** E5-PNGMETA-01：元信息映射 / 迟到守卫 / processor 能力。 */

const source: ProcessorSource = {
  blob: new Blob(['png'], { type: 'image/png' }),
  width: 120,
  height: 100,
  mimeType: 'image/png',
}

function success(): PngMetadataSuccess {
  return {
    ok: true,
    width: 120,
    height: 100,
    bitDepth: 8,
    colorType: 6,
    colorTypeName: 'rgba',
    chunks: [
      { type: 'IHDR', length: 13, offset: 8, crc: 1, valid: true, safeToCopy: false, critical: true },
      { type: 'tEXt', length: 12, offset: 33, crc: 2, valid: true, safeToCopy: false, critical: false },
      { type: 'IDAT', length: 20, offset: 57, crc: 3, valid: true, safeToCopy: false, critical: true },
    ],
    text: [{ keyword: 'Author', text: 'CanvasForge', chunkType: 'tEXt' }],
    gamma: 0.45455,
    phys: { x: 2835, y: 2835, unit: 1 },
    srgb: { intent: 0 },
    iccp: { name: 'Profile', length: 17, hash: 'deadbeef' },
    exif: { length: 9 },
    time: { year: 2026, month: 10, day: 23, hour: 12, minute: 0, second: 0 },
    unknownChunks: [{ type: 'prVt', length: 4, offset: 90, crc: 4, valid: true, safeToCopy: true, critical: false }],
    crcValid: true,
  }
}

describe('summarizePngMetadata', () => {
  it('maps chunks/text/color fields into display rows', () => {
    const summary = summarizePngMetadata(success())
    expect(summary.crcValid).toBe(true)
    expect(summary.rows.map((row) => row.id)).toEqual(expect.arrayContaining(['dimensions', 'bitDepth', 'colorType', 'crc', 'gamma', 'phys', 'srgb', 'iccp', 'exif', 'time']))
    expect(summary).toMatchObject({ bitDepth: 8, colorType: 6, colorTypeName: 'rgba', highBitDepth: false })
    const hdr = summarizePngMetadata({ ...success(), bitDepth: 16, colorType: 2, colorTypeName: 'rgb' })
    expect(hdr).toMatchObject({ bitDepth: 16, highBitDepth: true })
    expect(hdr.rows.find((row) => row.id === 'hdr')?.value).toBe('16-bit / HDR')
    expect(hdr.rows.find((row) => row.id === 'bitDepth')?.value).toBe('16-bit')
    expect(summary.textRows[0]?.value).toBe('Author: CanvasForge')
    expect(summary.unknownChunks).toEqual(['prVt'])
    expect(summary.chunkCrcRows).toEqual([
      { type: 'IHDR', valid: true },
      { type: 'tEXt', valid: true },
      { type: 'IDAT', valid: true },
    ])
  })

  it('returns error code only for error results', () => {
    expect(pngMetadataErrorCode(success())).toBeUndefined()
    expect(pngMetadataErrorCode({ ok: false, error: { code: 'CRC_MISMATCH', message: 'bad' } })).toBe('CRC_MISMATCH')
  })
})

describe('PngMetadataRequestGuard', () => {
  it('accepts only the latest request token', () => {
    const guard = new PngMetadataRequestGuard()
    const first = guard.begin()
    expect(guard.isCurrent(first)).toBe(true)
    const second = guard.begin()
    expect(guard.isCurrent(first)).toBe(false)
    expect(guard.isCurrent(second)).toBe(true)
    guard.invalidate()
    expect(guard.isCurrent(second)).toBe(false)
  })
})

describe('ImageProcessor png-metadata capability', () => {
  function backend(capabilities: ProcessorCapability[]): RustWasmProcessorBackend {
    return {
      version: 'test',
      capabilities: new Set(capabilities),
      initialize: vi.fn(),
      process: vi.fn(async () => ({
        assetId: 'meta', blob: new Blob(['{}'], { type: 'application/json' }), width: 1, height: 1, mimeType: 'application/json',
      })),
      export: vi.fn(async () => new Blob()),
      dispose: vi.fn(),
    }
  }

  it('rejects when the capability is missing and parses JSON when present', async () => {
    const unsupported = new RustWasmImageProcessor(backend(['export']))
    await unsupported.initialize()
    await expect(unsupported.pngMetadata!({ source })).rejects.toMatchObject({ code: 'UNSUPPORTED', capability: 'png-metadata' })

    const model = backend(['png-metadata', 'export'])
    ;(model.process as ReturnType<typeof vi.fn>).mockResolvedValue({
      assetId: 'meta',
      blob: new Blob([JSON.stringify(success())], { type: 'application/json' }),
      width: 120,
      height: 100,
      mimeType: 'application/json',
    })
    const supported = new RustWasmImageProcessor(model)
    await supported.initialize()
    const result = await supported.pngMetadata!({ source })
    expect(result).toMatchObject({ ok: true, width: 120, gamma: 0.45455 })
  })
})
