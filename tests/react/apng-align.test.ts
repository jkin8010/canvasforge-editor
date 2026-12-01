import { describe, expect, it, vi } from 'vitest'

import { RustWasmImageProcessor, type ProcessorCapability, type ProcessorSource, type RustWasmProcessorBackend } from '../../src/processor/index.js'

/** APNG-D73-01：align 能力/结果适配（Rust 语义由 cargo 测试覆盖）。 */

const source: ProcessorSource = { blob: new Blob(['apng'], { type: 'image/png' }), width: 80, height: 60, mimeType: 'image/png' }

function backend(capabilities: ProcessorCapability[], result: { blob: Blob; width: number; height: number; mimeType: string; metadata?: Record<string, unknown> }): RustWasmProcessorBackend {
  return {
    version: 'test', capabilities: new Set(capabilities), initialize: vi.fn(),
    process: vi.fn(async () => ({ assetId: 'a', ...result })),
    export: vi.fn(async () => new Blob()), dispose: vi.fn(),
  }
}

describe('ImageProcessor apng-align capability', () => {
  it('rejects missing capability and parses aligned metadata', async () => {
    const unsupported = new RustWasmImageProcessor(backend(['apng-trim'], { blob: new Blob(), width: 80, height: 60, mimeType: 'image/png' }))
    await unsupported.initialize()
    await expect(unsupported.apngAlign!({ source, options: { referenceFrame: 0, anchor: 'top-left' } })).rejects.toMatchObject({ code: 'UNSUPPORTED', capability: 'apng-align' })

    const supported = new RustWasmImageProcessor(backend(['apng-align'], {
      blob: new Blob(['aligned'], { type: 'image/png' }), width: 40, height: 30, mimeType: 'image/png',
      metadata: {
        changed: true,
        fromCanvas: { width: 80, height: 60 },
        toCanvas: { width: 40, height: 30 },
        referenceFrame: 1,
        anchor: 'center',
        mode: 'preserve-motion',
        referenceAnchor: { x: 10, y: 8 },
        suggestedTarget: { x: 12, y: 9 },
        globalDelta: { x: 2, y: 1 },
        frameCount: 3,
        totalDurationMs: 300,
        loopCount: 2,
        frames: [{ index: 0, x: 0, y: 0, width: 4, height: 4, durationMs: 100, anchorX: 2, anchorY: 2 }],
      },
    }))
    await supported.initialize()
    const result = await supported.apngAlign!({ source, options: { referenceFrame: 1, anchor: 'center', mode: 'preserve-motion', target: { x: 12, y: 9 } } })
    expect(result).toMatchObject({
      ok: true, changed: true, fromCanvas: { width: 80, height: 60 }, toCanvas: { width: 40, height: 30 },
      referenceFrame: 1, anchor: 'center', mode: 'preserve-motion', referenceAnchor: { x: 10, y: 8 },
      suggestedTarget: { x: 12, y: 9 }, globalDelta: { x: 2, y: 1 }, frameCount: 3, totalDurationMs: 300, loopCount: 2,
    })
    if (result.ok) expect(result.frames[0]).toMatchObject({ anchorX: 2, anchorY: 2, durationMs: 100 })
  })

  it('maps structured Rust errors to an error result', async () => {
    const failed = new RustWasmImageProcessor(backend(['apng-align'], {
      blob: new Blob([JSON.stringify({ ok: false, error: { code: 'EMPTY_REFERENCE', message: 'empty' } })], { type: 'application/json' }),
      width: 80, height: 60, mimeType: 'application/json',
    }))
    await failed.initialize()
    await expect(failed.apngAlign!({ source, options: { referenceFrame: 0, anchor: 'top-left' } })).resolves.toEqual({ ok: false, error: { code: 'EMPTY_REFERENCE', message: 'empty' } })
  })
})
