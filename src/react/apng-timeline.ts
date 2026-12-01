/** E6.1a PLAY-UI-01：APNG 时间轴布局纯函数。 */
export interface TimelineFrame {
  readonly durationMs: number
}

export interface TimelineClipLayout {
  readonly index: number
  readonly leftPx: number
  readonly widthPx: number
}

export interface TimelineLayout {
  readonly clips: readonly TimelineClipLayout[]
  readonly totalWidthPx: number
  readonly minWidthPx: number
}

/** 按 duration 比例分配像素宽度，并保证每帧 ≥ minWidthPx。 */
export function computeTimelineLayout(
  frames: readonly TimelineFrame[],
  totalWidthPx = 320,
  minWidthPx = 16,
): TimelineLayout {
  const duration = frames.reduce((sum, frame) => sum + Math.max(0, frame.durationMs), 0)
  let left = 0
  const clips = frames.map((frame, index) => {
    const ratio = duration > 0 ? Math.max(0, frame.durationMs) / duration : frames.length > 0 ? 1 / frames.length : 0
    const widthPx = Math.max(minWidthPx, ratio * totalWidthPx)
    const clip = { index, leftPx: left, widthPx }
    left += widthPx
    return clip
  })
  return { clips, totalWidthPx: Math.max(totalWidthPx, left), minWidthPx }
}

/** 当前时间在时间轴上的百分比（0–100）。 */
export function playheadPercent(timeMs: number, totalMs: number): number {
  if (!Number.isFinite(totalMs) || totalMs <= 0) return 0
  return Math.min(100, Math.max(0, (timeMs / totalMs) * 100))
}

export interface TimelineTick {
  readonly timeMs: number
  readonly percent: number
  readonly label: string
}

/** 自适应刻度：默认 4 等分（含首尾），用于时间标尺。 */
export function timelineTicks(totalMs: number, divisions = 4): readonly TimelineTick[] {
  if (!Number.isFinite(totalMs) || totalMs <= 0 || divisions < 1) {
    return [{ timeMs: 0, percent: 0, label: '0 ms' }]
  }
  return Array.from({ length: divisions + 1 }, (_, index) => {
    const timeMs = (totalMs * index) / divisions
    return { timeMs, percent: (index / divisions) * 100, label: `${Math.round(timeMs)} ms` }
  })
}
