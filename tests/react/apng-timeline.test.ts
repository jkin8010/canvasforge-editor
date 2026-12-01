import { describe, expect, it } from 'vitest'

import { computeTimelineLayout, playheadPercent, timelineTicks } from '../../src/react/apng-timeline.js'

/** E6.1a PLAY-UI-01：时间轴 clip / playhead / 刻度。 */

describe('computeTimelineLayout', () => {
  it('uses duration proportions and cumulative offsets', () => {
    const layout = computeTimelineLayout([{ durationMs: 100 }, { durationMs: 20 }, { durationMs: 50 }], 320, 16)
    expect(layout.clips[0]?.widthPx).toBeCloseTo(188.235, 3)
    expect(layout.clips[1]?.widthPx).toBeCloseTo(37.647, 3)
    expect(layout.clips[2]?.widthPx).toBeCloseTo(94.118, 3)
    expect(layout.clips[0]?.leftPx).toBe(0)
    expect(layout.clips[1]?.leftPx).toBeCloseTo(188.235, 3)
    expect(layout.clips[2]?.leftPx).toBeCloseTo(225.882, 3)
    expect(layout.totalWidthPx).toBeGreaterThanOrEqual(320)
  })

  it('enforces a minimum clickable width for very short frames', () => {
    const layout = computeTimelineLayout([{ durationMs: 100 }, { durationMs: 1 }], 100, 16)
    expect(layout.clips[1]?.widthPx).toBe(16)
    expect(layout.clips[0]?.widthPx).toBeGreaterThan(80)
  })

  it('handles empty and zero-duration frames without NaN', () => {
    expect(computeTimelineLayout([], 320, 16).clips).toEqual([])
    const zero = computeTimelineLayout([{ durationMs: 0 }, { durationMs: 0 }], 100, 16)
    expect(zero.clips.every((clip) => Number.isFinite(clip.widthPx) && clip.widthPx >= 16)).toBe(true)
  })
})

describe('playheadPercent / timelineTicks', () => {
  it('clamps playhead to 0–100', () => {
    expect(playheadPercent(0, 170)).toBe(0)
    expect(playheadPercent(85, 170)).toBe(50)
    expect(playheadPercent(170, 170)).toBe(100)
    expect(playheadPercent(-10, 170)).toBe(0)
    expect(playheadPercent(10, 0)).toBe(0)
  })

  it('produces evenly spaced ticks with labels', () => {
    const ticks = timelineTicks(170, 4)
    expect(ticks.map((tick) => tick.timeMs)).toEqual([0, 42.5, 85, 127.5, 170])
    expect(ticks.map((tick) => tick.percent)).toEqual([0, 25, 50, 75, 100])
    expect(ticks[4]?.label).toBe('170 ms')
    expect(timelineTicks(0)[0]?.timeMs).toBe(0)
  })
})
