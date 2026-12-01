import { describe, expect, it, vi } from 'vitest'

import { RustWasmImageProcessor, type ProcessorCapability, type ProcessorSource, type RustWasmProcessorBackend } from '../../src/processor/index.js'
import type { ApngFramesSuccess } from '../../src/processor/apng-frame-types.js'
import { apngFrameDataUrl } from '../../src/processor/apng-frame-types.js'
import {
  advancePlaybackTime,
  currentFrameOf,
  formatPlaybackTime,
  frameIndexAtTime,
  frameStartTime,
  seekPlaybackTime,
  stepFrameTime,
  totalDurationMs,
} from '../../src/react/apng-player.js'

/** E6-APNG-02：播放模型 + apngFrames 能力。 */

const frames = [{ durationMs: 100 }, { durationMs: 20 }, { durationMs: 50 }]
const source: ProcessorSource = { blob: new Blob(['apng'], { type: 'image/png' }), width: 80, height: 60, mimeType: 'image/png' }

function success(): ApngFramesSuccess {
  return {
    ok: true,
    animated: true,
    canvas: { width: 80, height: 60 },
    loopCount: 0,
    totalDurationMs: 170,
    frames: frames.map((frame, index) => ({
      index,
      durationMs: frame.durationMs,
      disposeOp: 0,
      disposeOpName: 'NONE',
      blendOp: 0,
      blendOpName: 'SOURCE',
      x: 0,
      y: 0,
      width: 80,
      height: 60,
      pngBase64: 'iVBORw0KGgo=',
    })),
  }
}

describe('apng-player model', () => {
  it('maps time to frames with loop and boundaries', () => {
    expect(totalDurationMs(frames)).toBe(170)
    expect(frameIndexAtTime(frames, 0)).toBe(0)
    expect(frameIndexAtTime(frames, 99.9)).toBe(0)
    expect(frameIndexAtTime(frames, 100)).toBe(1)
    expect(frameIndexAtTime(frames, 119.9)).toBe(1)
    expect(frameIndexAtTime(frames, 120)).toBe(2)
    expect(frameIndexAtTime(frames, 169.9)).toBe(2)
    expect(frameIndexAtTime(frames, 170)).toBe(0)
    expect(frameIndexAtTime(frames, -1)).toBe(2)
    expect(frameIndexAtTime([], 10)).toBe(0)
  })

  it('computes frame starts/steps with wrapping', () => {
    expect(frameStartTime(frames, 0)).toBe(0)
    expect(frameStartTime(frames, 1)).toBe(100)
    expect(frameStartTime(frames, 2)).toBe(120)
    expect(frameStartTime(frames, 3)).toBe(0)
    expect(stepFrameTime(frames, 0, 1)).toBe(100)
    expect(stepFrameTime(frames, 0, -1)).toBe(120)
    expect(stepFrameTime(frames, 2, 1)).toBe(0)
  })

  it('scales speed, seeks and clamps', () => {
    expect(advancePlaybackTime(0, 100, 2, 170)).toBe(30)
    expect(advancePlaybackTime(0, 100, 0.5, 170)).toBe(50)
    expect(advancePlaybackTime(160, 100, 1, 170)).toBe(90)
    expect(seekPlaybackTime(-5, 170)).toBe(0)
    expect(seekPlaybackTime(170, 170)).toBeLessThan(170)
    expect(seekPlaybackTime(50, 0)).toBe(0)
    expect(formatPlaybackTime(99.6)).toBe('100 ms')
    expect(currentFrameOf([], 15)).toBeUndefined()
  })

  it('builds data URLs for Rust-encoded frames', () => {
    expect(apngFrameDataUrl({ pngBase64: 'QUJD' })).toBe('data:image/png;base64,QUJD')
  })
})

describe('ImageProcessor apng-frames capability', () => {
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
    const unsupported = new RustWasmImageProcessor(backend(['apng-info']))
    await unsupported.initialize()
    await expect(unsupported.apngFrames!({ source })).rejects.toMatchObject({ code: 'UNSUPPORTED', capability: 'apng-frames' })

    const model = backend(['apng-frames'])
    ;(model.process as ReturnType<typeof vi.fn>).mockResolvedValue({ assetId: 'a', blob: new Blob([JSON.stringify(success())], { type: 'application/json' }), width: 80, height: 60, mimeType: 'application/json' })
    const supported = new RustWasmImageProcessor(model)
    await supported.initialize()
    expect(await supported.apngFrames!({ source })).toMatchObject({ ok: true, totalDurationMs: 170 })
  })
})
