import { describe, expect, it } from 'vitest'

import {
  advanceTimeline,
  frameStartMs,
  initialTimeline,
  seekTimeline,
  totalDurationMs,
} from '../../src/react/apng/apng-timeline.js'

/**
 * APNG 播放时间轴。
 *
 * 与 Leafer 的 VideoDecoder 同构：只把"真实时间 + 倍速"换算成第几帧，不涉及渲染。
 * 播放器与画布元素都依赖它，所以边界值要钉死。
 */

const frames = [{ durationMs: 100 }, { durationMs: 50 }, { durationMs: 200 }]

describe('apng playback timeline', () => {
  it('sums frame durations', () => {
    expect(totalDurationMs(frames)).toBe(350)
    expect(totalDurationMs([])).toBe(0)
  })

  it('advances within a frame without changing index', () => {
    const next = advanceTimeline(initialTimeline(), frames, 30)
    expect(next.index).toBe(0)
    expect(next.elapsedMs).toBe(30)
  })

  it('crosses into the next frame and carries the remainder', () => {
    const next = advanceTimeline(initialTimeline(), frames, 130)
    expect(next.index).toBe(1)
    expect(next.elapsedMs).toBe(30)
  })

  it('applies the playback rate to the elapsed time', () => {
    // 2x 下 60ms 真实时间等于 120ms 素材时间：跨过第一帧。
    const next = advanceTimeline(initialTimeline(), frames, 60, { rate: 2 })
    expect(next.index).toBe(1)
    expect(next.elapsedMs).toBe(20)
  })

  it('wraps to the first frame when playing past the end', () => {
    const next = advanceTimeline(initialTimeline(), frames, 380)
    expect(next.index).toBe(0)
    expect(next.loops).toBe(1)
    expect(next.ended).toBe(false)
  })

  it('stops on the last frame once the loop budget is spent', () => {
    const next = advanceTimeline(initialTimeline(), frames, 350, { loopCount: 1 })
    expect(next).toMatchObject({ index: 2, loops: 1, ended: true })
  })

  it('does not move once ended', () => {
    const ended = advanceTimeline(initialTimeline(), frames, 350, { loopCount: 1 })
    expect(advanceTimeline(ended, frames, 500)).toEqual(ended)
  })

  it('ignores an empty frame list', () => {
    expect(advanceTimeline(initialTimeline(), [], 100)).toEqual(initialTimeline())
  })

  it('seeks to the frame containing the given time', () => {
    expect(seekTimeline(frames, 0).index).toBe(0)
    expect(seekTimeline(frames, 120).index).toBe(1)
    expect(seekTimeline(frames, 300).index).toBe(2)
    // 越界夹到首尾，不会返回不存在的帧。
    expect(seekTimeline(frames, -50).index).toBe(0)
    expect(seekTimeline(frames, 9_999).index).toBe(2)
  })

  /*
   * 播放时每 tick 最多前进一帧：主线程卡顿后不追赶，否则画面会直接跳过去。
   */
  it('never advances more than one frame per step when capped', () => {
    const next = advanceTimeline(initialTimeline(), frames, 5_000, { maxSteps: 1 })
    expect(next.index).toBe(1)
    // 剩余时间保留下来，下一 tick 继续按顺序走，而不是一次性跳到末帧。
    expect(next.elapsedMs).toBeGreaterThan(0)
  })

  it('reports the start time of a frame', () => {
    expect(frameStartMs(frames, 0)).toBe(0)
    expect(frameStartMs(frames, 1)).toBe(100)
    expect(frameStartMs(frames, 2)).toBe(150)
    expect(frameStartMs(frames, 99)).toBe(150)
  })
})
