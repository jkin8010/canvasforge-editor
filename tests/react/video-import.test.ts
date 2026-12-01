import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { applyDocumentPatches } from '../../src/core/document/apply-document-patches.js'
import { VideoEstimateToken, computeVideoFramePlan, computeVideoOutputSize, createVideoExportPlan, createVideoImportPatches, estimateSampleTimes, estimateVideoImportSize, formatEstimateMb, videoClipLayerName, videoExportFileName } from '../../src/react/video-import.js'

/** VIDEO-01：抽帧计划 / 导入补丁。 */
describe('computeVideoFramePlan', () => {
  it('computes in/out/fps frame times and durations', () => {
    const plan = computeVideoFramePlan({ durationSec: 1, inSec: 0, outSec: 0.5, fps: 10 })
    expect(plan.error).toBeUndefined()
    expect(plan.count).toBe(5)
    expect(plan.durationMs).toBe(100)
    expect(plan.timesSec).toEqual([0, 0.1, 0.2, 0.3, 0.4])
    const fps6 = computeVideoFramePlan({ durationSec: 1, inSec: 0.1, outSec: 0.6, fps: 6 })
    expect(fps6.count).toBe(3)
    expect(fps6.timesSec[0]).toBe(0.1)
  })

  it('rejects invalid ranges, long clips and too many frames', () => {
    expect(computeVideoFramePlan({ durationSec: 1, inSec: 0.5, outSec: 0.2, fps: 10 }).error).toBe('INVALID_RANGE')
    expect(computeVideoFramePlan({ durationSec: 1, inSec: 0, outSec: 1.5, fps: 10 }).error).toBe('INVALID_RANGE')
    expect(computeVideoFramePlan({ durationSec: 40, inSec: 0, outSec: 31, fps: 10 }).error).toBe('CLIP_TOO_LONG')
    expect(computeVideoFramePlan({ durationSec: 30, inSec: 0, outSec: 30, fps: 24 }).error).toBe('FRAME_LIMIT')
    expect(computeVideoFramePlan({ durationSec: 1, inSec: 0.99, outSec: 1, fps: 10 }).error).toBe('NO_FRAMES')
  })
})

describe('computeVideoOutputSize', () => {
  it('supports original/75/50/fit1920 without upscaling', () => {
    expect(computeVideoOutputSize(1920, 1080, 'original')).toEqual({ width: 1920, height: 1080 })
    expect(computeVideoOutputSize(1920, 1080, '75')).toEqual({ width: 1440, height: 810 })
    expect(computeVideoOutputSize(1920, 1080, '50')).toEqual({ width: 960, height: 540 })
    expect(computeVideoOutputSize(1920, 1080, 'fit1920')).toEqual({ width: 1920, height: 1080 })
    expect(computeVideoOutputSize(3840, 2160, 'fit1920')).toEqual({ width: 1920, height: 1080 })
    expect(computeVideoOutputSize(1080, 1920, 'fit1920')).toEqual({ width: 1080, height: 1920 })
    expect(computeVideoOutputSize(1001, 999, '50')).toEqual({ width: 500, height: 499 })
    expect(computeVideoOutputSize(1920, 1080, '25')).toEqual({ width: 480, height: 270 })
    expect(computeVideoOutputSize(1080, 1920, '25')).toEqual({ width: 270, height: 480 })
    expect(computeVideoOutputSize(3840, 2160, '25')).toEqual({ width: 960, height: 540 })
    expect(computeVideoOutputSize(16, 9, '25')).toEqual({ width: 4, height: 2 })
    expect(computeVideoOutputSize(1920, 1080, 'fit1280')).toEqual({ width: 1280, height: 720 })
    expect(computeVideoOutputSize(1080, 1920, 'fit1280')).toEqual({ width: 720, height: 1280 })
    expect(computeVideoOutputSize(3840, 2160, 'fit1280')).toEqual({ width: 1280, height: 720 })
    expect(computeVideoOutputSize(1280, 720, 'fit1280')).toEqual({ width: 1280, height: 720 })
    expect(computeVideoOutputSize(1000, 500, 'fit1280')).toEqual({ width: 1000, height: 500 })
    expect(computeVideoOutputSize(1001, 999, 'fit1280')).toEqual({ width: 1001, height: 999 })
  })
})

describe('video import size estimate', () => {
  it('estimates APNG/peak bytes and threshold levels', () => {
    const ok = estimateVideoImportSize({ samplePngBytes: [100_000, 100_000, 100_000], frameCount: 10 })
    expect(ok.averagePngBytes).toBe(100_000)
    expect(ok.estimatedApngBytes).toBe(1_000_000)
    expect(ok.estimatedPeakBytes).toBe(1_000_000 * 4 + 64 * 1024 * 1024)
    expect(ok.level).toBe('ok')
    const warn = estimateVideoImportSize({ samplePngBytes: [400_000], frameCount: 200 })
    expect(warn.estimatedApngBytes).toBe(80_000_000)
    expect(warn.level).toBe('warn')
    const blocked = estimateVideoImportSize({ samplePngBytes: [500_000], frameCount: 240 })
    expect(blocked.level).toBe('blocked')
    const noSamples = estimateVideoImportSize({ samplePngBytes: [], frameCount: 240 })
    expect(noSamples.estimatedApngBytes).toBe(0)
    expect(noSamples.level).toBe('ok')
    expect(formatEstimateMb(96 * 1024 * 1024)).toBe('96.0 MB')
  })

  it('samples in/mid/out-epsilon and guards stale tokens', () => {
    expect(estimateSampleTimes(0, 10)).toEqual([0, 5, 9.999])
    expect(estimateSampleTimes(2, 3, 3)).toEqual([2, 2.5, 2.999])
    expect(estimateSampleTimes(1, 1)).toEqual([])
    const token = new VideoEstimateToken()
    const first = token.begin()
    const second = token.begin()
    expect(token.isCurrent(first)).toBe(false)
    expect(token.isCurrent(second)).toBe(true)
    token.cancel()
    expect(token.isCurrent(second)).toBe(false)
  })
})

describe('video export plan', () => {
  it('builds safe clip file names and loop counts without document writes', () => {
    expect(videoExportFileName('my clip.mp4', 0, 0.5)).toBe('my clip-0.00-0.50.png')
    expect(videoExportFileName('bad/name:*?', 1.234, 5.678)).toBe('bad-name----1.23-5.68.png')
    expect(videoExportFileName('   ', 0, 1)).toBe('video-0.00-1.00.png')
    expect(createVideoExportPlan({ fileName: 'clip.mp4', inSec: 0, outSec: 0.5, loopSelection: 'keep' })).toEqual({ fileName: 'clip-0.00-0.50.png', loopCount: 0 })
    expect(createVideoExportPlan({ fileName: 'clip.mp4', inSec: 0, outSec: 0.5, loopSelection: 'infinite' }).loopCount).toBe(0)
    expect(createVideoExportPlan({ fileName: 'clip.mp4', inSec: 0, outSec: 0.5, loopSelection: '2' }).loopCount).toBe(2)
  })
})

describe('createVideoImportPatches', () => {
  it('adds a centered image asset/layer and appends rootLayerIds in one patch set', () => {
    const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 1000, height: 600, background: '#fff' })
    document.rootLayerIds = ['existing']
    document.layers.existing = { id: 'existing', type: 'shape', name: 'Existing', parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 10, height: 10 }, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }, shape: 'rectangle', fill: { kind: 'solid', color: '#000' } } as never
    const result = createVideoImportPatches(document, { layerId: 'clip-layer', assetId: 'clip-asset', name: videoClipLayerName('my video.mp4'), dataUrl: 'data:image/png;base64,QUJD', width: 200, height: 100 })
    expect(result.patches).toHaveLength(3)
    const applied = applyDocumentPatches(document, result.patches as never)
    expect(applied.assets['clip-asset']).toMatchObject({ mimeType: 'image/png', width: 200, height: 100 })
    expect(applied.layers['clip-layer']).toMatchObject({ type: 'image', name: 'my video clip', assetId: 'clip-asset', size: { width: 200, height: 100 } })
    const transform = (applied.layers['clip-layer'] as unknown as { transform: { x: number; y: number; scaleX: number } }).transform
    expect(transform.scaleX).toBe(1)
    expect(transform.x).toBe(400)
    expect(transform.y).toBe(250)
    expect(applied.rootLayerIds).toEqual(['existing', 'clip-layer'])
    expect(applied.layers.existing).toEqual(document.layers.existing)
  })
})
