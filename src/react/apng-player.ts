import type { ApngDecodedFrame } from '../processor/apng-frame-types.js'

/** E6-APNG-02：纯播放模型（时间轴/倍速/步进/定位/循环）。 */
export interface PlaybackFrame {
  readonly durationMs: number
}

export function totalDurationMs(frames: readonly PlaybackFrame[]): number {
  return frames.reduce((sum, frame) => sum + Math.max(0, frame.durationMs), 0)
}

/** 时间 → 帧索引；无限循环，负时间/超总时长取模。 */
export function frameIndexAtTime(frames: readonly PlaybackFrame[], timeMs: number): number {
  if (frames.length === 0) return 0
  const total = totalDurationMs(frames)
  if (total <= 0) return 0
  const wrapped = ((timeMs % total) + total) % total
  let cursor = 0
  for (let index = 0; index < frames.length; index += 1) {
    const duration = Math.max(0, frames[index]!.durationMs)
    if (wrapped < cursor + duration || index === frames.length - 1) return index
    cursor += duration
  }
  return frames.length - 1
}

/** 某帧的起始时间（循环域 [0,total)）。 */
export function frameStartTime(frames: readonly PlaybackFrame[], index: number): number {
  if (frames.length === 0) return 0
  const total = totalDurationMs(frames)
  const normalized = ((index % frames.length) + frames.length) % frames.length
  let start = 0
  for (let cursor = 0; cursor < normalized; cursor += 1) start += Math.max(0, frames[cursor]!.durationMs)
  return total > 0 ? start % total : 0
}

/** 前进/后退 N 帧并返回目标帧起始时间（循环）。 */
export function stepFrameTime(frames: readonly PlaybackFrame[], currentIndex: number, delta: number): number {
  return frameStartTime(frames, currentIndex + delta)
}

/** 倍速推进时间：surface time 按 speed 缩放，循环。 */
export function advancePlaybackTime(currentMs: number, deltaMs: number, speed: number, total: number): number {
  if (total <= 0) return 0
  const next = currentMs + deltaMs * speed
  return ((next % total) + total) % total
}

/** seek 夹取到 [0,total)（播放时循环）。 */
export function seekPlaybackTime(timeMs: number, total: number): number {
  if (total <= 0) return 0
  return Math.min(total - 0.001, Math.max(0, timeMs))
}

export function formatPlaybackTime(ms: number): string {
  return `${Math.round(ms)} ms`
}

export function currentFrameOf(frames: readonly ApngDecodedFrame[], timeMs: number): ApngDecodedFrame | undefined {
  if (frames.length === 0) return undefined
  return frames[frameIndexAtTime(frames, timeMs)]
}
