import { describe, expect, it, vi } from 'vitest'

import { RustWasmImageProcessor } from '../../src/processor/image-processor.js'
import type { RustWasmProcessorBackend } from '../../src/processor/types.js'

function fakeBackend(exportGif?: (json: string) => Promise<string>): RustWasmProcessorBackend {
  const backend = {
    version: 'test',
    capabilities: new Set(['gif-export'] as const),
    process: vi.fn(),
    export: vi.fn(),
    ...(exportGif ? { exportGif } : {}),
  }
  return backend as unknown as RustWasmProcessorBackend
}

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47])

describe('ImageProcessor.exportGif', () => {
  it('encodes frames into a request and decodes the result', async () => {
    const gifBytes = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
    const calls: string[] = []
    const backend = fakeBackend(async (json) => {
      calls.push(json)
      return JSON.stringify({
        ok: true,
        frameCount: 2,
        byteSize: gifBytes.length,
        gifBase64: Buffer.from(gifBytes).toString('base64'),
      })
    })

    const processor = new RustWasmImageProcessor(backend)
    const result = await processor.exportGif({
      frames: [
        { png: PNG_BYTES, delayMs: 120 },
        { png: PNG_BYTES, delayMs: 80 },
      ],
      repeat: false,
    })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.frameCount).toBe(2)
      expect(Array.from(result.bytes)).toEqual(Array.from(gifBytes))
    }

    const request = JSON.parse(calls[0] as string) as { frames: Array<{ pngBase64: string; delayMs: number }>; repeat: boolean }
    expect(request.frames).toHaveLength(2)
    expect(request.frames[0]?.delayMs).toBe(120)
    expect(request.repeat).toBe(false)
    expect(Buffer.from(request.frames[0]!.pngBase64, 'base64').equals(Buffer.from(PNG_BYTES))).toBe(true)
  })

  it('maps rust error codes through', async () => {
    const backend = fakeBackend(async () =>
      JSON.stringify({ ok: false, code: 'SIZE_MISMATCH', message: '帧尺寸不一致' }),
    )
    const processor = new RustWasmImageProcessor(backend)
    const result = await processor.exportGif({ frames: [{ png: PNG_BYTES, delayMs: 100 }] })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('SIZE_MISMATCH')
      expect(result.message).toContain('帧尺寸')
    }
  })

  it('reports UNSUPPORTED_BACKEND when the backend lacks the capability', async () => {
    const processor = new RustWasmImageProcessor(fakeBackend())
    const result = await processor.exportGif({ frames: [{ png: PNG_BYTES, delayMs: 100 }] })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('UNSUPPORTED_BACKEND')
  })

  it('falls back to ENCODE_FAILED on malformed json', async () => {
    const processor = new RustWasmImageProcessor(fakeBackend(async () => 'not json'))
    const result = await processor.exportGif({ frames: [{ png: PNG_BYTES, delayMs: 100 }] })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('ENCODE_FAILED')
  })
})
