/**
 * APNG 播放时间轴。
 *
 * 与 Leafer 的 VideoDecoder 同构：只管"时间 → 第几帧"，不碰渲染。
 * 抽成纯函数便于单测，元素层只负责在帧变化时让画布重绘。
 */

export interface ApngFrameTiming {
  readonly durationMs: number
}

export interface ApngTimelineOptions {
  /** 倍速，1 为原始速度。 */
  readonly rate?: number
  /** 循环次数上限；Infinity 表示一直播。 */
  readonly loopCount?: number
  /**
   * 单次推进最多跨几帧。
   *
   * 播放时传 1：卡顿或掉帧后不要"追赶"——追赶会让观众看到画面直接跳过去，
   * 比慢一点点更明显。默认不限，便于纯计算场景一次推进到位。
   */
  readonly maxSteps?: number
}

export interface ApngTimelineState {
  readonly index: number
  readonly elapsedMs: number
  readonly loops: number
  readonly ended: boolean
}

/** 单轮总时长（毫秒）。 */
export function totalDurationMs(frames: readonly ApngFrameTiming[]): number {
  return frames.reduce((sum, frame) => sum + Math.max(1, frame.durationMs), 0)
}

/** 起始状态。 */
export function initialTimeline(): ApngTimelineState {
  return { index: 0, elapsedMs: 0, loops: 0, ended: false }
}

/**
 * 推进时间轴。
 *
 * `deltaMs` 是**真实经过的时间**，倍速在这里乘上去；一次推进可跨多帧
 * （低帧率或高倍速时），循环到上限就停在最后一帧并标记 ended。
 */
export function advanceTimeline(
  state: ApngTimelineState,
  frames: readonly ApngFrameTiming[],
  deltaMs: number,
  options: ApngTimelineOptions = {},
): ApngTimelineState {
  if (frames.length === 0 || state.ended) return state
  const rate = Number.isFinite(options.rate) && (options.rate ?? 0) > 0 ? options.rate! : 1
  const maxLoops = options.loopCount ?? Infinity

  let index = state.index
  let elapsed = state.elapsedMs + Math.max(0, deltaMs) * rate
  let loops = state.loops

  // 上限防呆：一帧 1ms、倍速极高时也不要转死循环。
  const maxSteps = options.maxSteps ?? Number.POSITIVE_INFINITY
  let steps = 0
  let guard = 0
  while (guard < 10_000 && steps < maxSteps) {
    const current = frames[index]!
    const duration = Math.max(1, current.durationMs)
    if (elapsed < duration) break
    elapsed -= duration
    const next = index + 1
    if (next >= frames.length) {
      loops += 1
      if (loops >= maxLoops) {
        return { index: frames.length - 1, elapsedMs: 0, loops, ended: true }
      }
      index = 0
    } else {
      index = next
    }
    steps += 1
    guard += 1
  }

  return { index, elapsedMs: elapsed, loops, ended: false }
}

/** 按时间跳转（进度拖拽）；落在哪一帧的区间就返回哪一帧。 */
export function seekTimeline(frames: readonly ApngFrameTiming[], timeMs: number): ApngTimelineState {
  if (frames.length === 0) return initialTimeline()
  const total = totalDurationMs(frames)
  if (total <= 0) return initialTimeline()
  let remaining = Math.min(Math.max(0, timeMs), Math.max(0, total - 1))
  for (let index = 0; index < frames.length; index += 1) {
    const duration = Math.max(1, frames[index]!.durationMs)
    if (remaining < duration) return { index, elapsedMs: remaining, loops: 0, ended: false }
    remaining -= duration
  }
  return { index: frames.length - 1, elapsedMs: 0, loops: 0, ended: false }
}

/** 某一帧的起始时间（进度条刻度）。 */
export function frameStartMs(frames: readonly ApngFrameTiming[], index: number): number {
  const clamped = Math.min(Math.max(0, index), Math.max(0, frames.length - 1))
  let sum = 0
  for (let i = 0; i < clamped; i += 1) sum += Math.max(1, frames[i]!.durationMs)
  return sum
}
