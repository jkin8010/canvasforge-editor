import { describe, expect, it } from 'vitest'

import {
  VIDEO_MATTING_MAX_FRAMES, VideoMattingError, composeFrameWithMatte, mockMatteCoverage, mockVideoMattingProvider,
  resolveVideoMattingMode, resolveVideoMattingProvider, videoMattingFrameLimitError,
} from '../../src/react/video/video-matting.js'

const WIDTH = 8
const HEIGHT = 6
function rgba(fill = 200): Uint8ClampedArray {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4)
  for (let index = 0; index < data.length; index += 4) {
    data[index] = fill
    data[index + 1] = fill
    data[index + 2] = fill
    data[index + 3] = 255
  }
  return data
}

describe('video matting provider contract', () => {
  it('resolves mock by default and off explicitly', () => {
    expect(resolveVideoMattingMode('')).toBe('mock')
    expect(resolveVideoMattingMode('?video-matting=off')).toBe('off')
    // 远端逐帧抠像不在公开快照内：任何未知取值都回落到离线 Mock。
    expect(resolveVideoMattingMode('?video-matting=real')).toBe('mock')
    expect(resolveVideoMattingProvider('mock')?.id).toBe('mock-ellipse')
    expect(resolveVideoMattingProvider('off')).toBeUndefined()
  })

  it('produces deterministic coverage with partial alpha', async () => {
    const frame = { rgba: rgba(), width: WIDTH, height: HEIGHT, index: 0, timeSec: 0 }
    const first = await mockVideoMattingProvider.matte(frame, new AbortController().signal)
    const second = await mockVideoMattingProvider.matte(frame, new AbortController().signal)
    expect(Array.from(first.coverage)).toEqual(Array.from(second.coverage))
    expect(first.coverage[WIDTH * 3 + 4]).toBeGreaterThan(0)
    expect(first.coverage[0]).toBe(0)
    expect(Array.from(first.coverage).some((value) => value > 0 && value < 255)).toBe(true)
  })

  it('rejects mismatched dimensions and aborted signals', async () => {
    await expect(mockVideoMattingProvider.matte({ rgba: new Uint8ClampedArray(3), width: 2, height: 2, index: 0, timeSec: 0 }, new AbortController().signal)).rejects.toMatchObject({ code: 'VIDEO_MATTING_PROVIDER_FAILED' })
    const controller = new AbortController(); controller.abort()
    await expect(mockVideoMattingProvider.matte({ rgba: rgba(), width: WIDTH, height: HEIGHT, index: 0, timeSec: 0 }, controller.signal)).rejects.toBeInstanceOf(VideoMattingError)
  })
})

describe('frame matte composition', () => {
  it('multiplies original alpha by coverage and keeps RGB', () => {
    const source = new Uint8ClampedArray([10, 20, 30, 200, 40, 50, 60, 255])
    const composed = composeFrameWithMatte(source, new Uint8Array([0, 255]))
    expect(Array.from(composed)).toEqual([10, 20, 30, 0, 40, 50, 60, 255])
    const half = composeFrameWithMatte(source, new Uint8Array([128, 128]))
    expect(half[3]).toBe(100)
    expect(half[7]).toBe(128)
  })

  it('limits MVP frame count to 60', () => {
    expect(VIDEO_MATTING_MAX_FRAMES).toBe(60)
    expect(videoMattingFrameLimitError(60)).toBeUndefined()
    expect(videoMattingFrameLimitError(61)).toBe('VIDEO_MATTING_FRAME_LIMIT')
  })

  it('keeps mock coverage dimensions aligned to the frame', () => {
    const coverage = mockMatteCoverage(rgba(255), WIDTH, HEIGHT)
    expect(coverage).toHaveLength(WIDTH * HEIGHT)
  })
})
