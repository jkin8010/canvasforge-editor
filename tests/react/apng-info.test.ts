import { describe, expect, it, vi } from 'vitest'

import { RustWasmImageProcessor, type ProcessorCapability, type ProcessorSource, type RustWasmProcessorBackend } from '../../src/processor/index.js'
import type { ApngInfoSuccess } from '../../src/processor/apng-types.js'
import { apngBlendLabelKey, apngDisposeLabelKey, summarizeApngInfo } from '../../src/react/apng-info.js'

/** E6-APNG-01：APNG 帧映射 + apng-info capability。 */

const source: ProcessorSource = { blob: new Blob(['apng'], { type: 'image/png' }), width: 80, height: 60, mimeType: 'image/png' }

function apng(): ApngInfoSuccess {
  return {
    ok: true,
    animated: true,
    width: 80,
    height: 60,
    loopCount: 0,
    numFrames: 3,
    frames: [
      { index: 0, sequenceNumber: 0, width: 80, height: 60, xOffset: 0, yOffset: 0, delayNum: 10, delayDen: 100, delayMs: 100, disposeOp: 0, disposeOpName: 'NONE', blendOp: 0, blendOpName: 'SOURCE', dataChunks: 1, dataBytes: 10, usesDefaultImage: true },
      { index: 1, sequenceNumber: 1, width: 40, height: 30, xOffset: 10, yOffset: 10, delayNum: 2, delayDen: 100, delayMs: 20, disposeOp: 1, disposeOpName: 'BACKGROUND', blendOp: 1, blendOpName: 'OVER', dataChunks: 1, dataBytes: 8, usesDefaultImage: false },
      { index: 2, sequenceNumber: 3, width: 20, height: 20, xOffset: 20, yOffset: 20, delayNum: 5, delayDen: 0, delayMs: 50, disposeOp: 2, disposeOpName: 'PREVIOUS', blendOp: 0, blendOpName: 'SOURCE', dataChunks: 1, dataBytes: 7, usesDefaultImage: false },
    ],
    diagnostics: [],
  }
}

describe('summarizeApngInfo', () => {
  it('maps frames, infinite loop, rects, delays and dispose/blend keys', () => {
    const summary = summarizeApngInfo(apng())
    expect(summary.animated).toBe(true)
    expect(summary.infiniteLoop).toBe(true)
    expect(summary.frames).toHaveLength(3)
    expect(summary.frames[0]?.rect).toBe('0,0 80×60')
    expect(summary.frames[0]?.delayMs).toBe(100)
    expect(summary.frames[1]?.rect).toBe('10,10 40×30')
    expect(summary.frames[1]?.disposeKey).toContain('disposeBackground')
    expect(summary.frames[1]?.blendKey).toContain('blendOver')
    expect(summary.frames[0]?.usesDefaultImage).toBe(true)
    expect(apngDisposeLabelKey('PREVIOUS')).toContain('disposePrevious')
    expect(apngBlendLabelKey('SOURCE')).toContain('blendSource')
  })

  it('represents ordinary PNGs as static with no frames', () => {
    const summary = summarizeApngInfo({ ...apng(), animated: false, numFrames: 0, frames: [] })
    expect(summary.animated).toBe(false)
    expect(summary.frames).toHaveLength(0)
  })
})

describe('ImageProcessor apng-info capability', () => {
  function backend(capabilities: ProcessorCapability[]): RustWasmProcessorBackend {
    return {
      version: 'test',
      capabilities: new Set(capabilities),
      initialize: vi.fn(),
      process: vi.fn(async () => ({ assetId: 'a', blob: new Blob(['{}'], { type: 'application/json' }), width: 80, height: 60, mimeType: 'application/json' })),
      export: vi.fn(async () => new Blob()),
      dispose: vi.fn(),
    }
  }

  it('rejects missing capability and parses JSON when present', async () => {
    const unsupported = new RustWasmImageProcessor(backend(['image-metadata']))
    await unsupported.initialize()
    await expect(unsupported.apngInfo!({ source })).rejects.toMatchObject({ code: 'UNSUPPORTED', capability: 'apng-info' })

    const model = backend(['apng-info'])
    ;(model.process as ReturnType<typeof vi.fn>).mockResolvedValue({ assetId: 'a', blob: new Blob([JSON.stringify(apng())], { type: 'application/json' }), width: 80, height: 60, mimeType: 'application/json' })
    const supported = new RustWasmImageProcessor(model)
    await supported.initialize()
    const result = await supported.apngInfo!({ source })
    expect(result).toMatchObject({ ok: true, animated: true, numFrames: 3 })
  })
})
