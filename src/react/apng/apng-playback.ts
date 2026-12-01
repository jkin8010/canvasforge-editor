import { advanceTimeline, initialTimeline, seekTimeline, totalDurationMs, type ApngTimelineState } from './apng-timeline.js'

/**
 * 一段 APNG 在画布上的播放。
 *
 * 与 Leafer 官方 Video 元素同构：自己持有时序，每帧把画面写进图层的绘制源再让画布重绘。
 * 关键区别是它**不挂在 React 组件上**——组件只在选中时挂载，把播放绑在组件上会导致
 * "取消选中就停"。这里的实例由模块级 store 持有，选中与否都继续播。
 */

export interface ApngFrameSource {
  readonly url: string
  readonly durationMs: number
  /** 子区域偏移：APNG 只存变化的矩形，必须按它在画布上合成。 */
  readonly x?: number
  readonly y?: number
  readonly width?: number
  readonly height?: number
  /** 0=NONE 1=BACKGROUND 2=PREVIOUS（APNG dispose 语义）。 */
  readonly disposeOp?: number
  /** 0=SOURCE 1=OVER（APNG blend 语义）。 */
  readonly blendOp?: number
}

export interface ApngPlaybackState {
  readonly index: number
  readonly frameCount: number
  readonly playing: boolean
  readonly rate: number
  readonly loopCount: number
  readonly durationMs: number
}

type Listener = (state: ApngPlaybackState) => void

/** 播放需要的引擎能力：绑定绘制源 + 通知重绘。 */
export interface ApngFrameHost {
  bindLayerFrameCanvas?(layerId: string, canvas: HTMLCanvasElement | null): void
  refreshLayerFrame?(layerId: string): void
}

export class ApngPlayback {
  private frames: readonly ApngFrameSource[] = []
  private images: readonly HTMLImageElement[] = []
  private timeline: ApngTimelineState = initialTimeline()
  private playing = false
  private rate = 1
  private loopCount = Number.POSITIVE_INFINITY
  private rafId: number | null = null
  private lastTick = 0
  private readonly listeners = new Set<Listener>()
  private readonly canvas: HTMLCanvasElement
  /** 已载入的帧指纹：同一份帧重复 load 时不再重置时间轴。 */
  private loadedKey = ''
  /** 已经合成到第几帧；用于判断能否只增量合成。 */
  private compositedUpTo = -1
  /** dispose=PREVIOUS 的帧快照。 */
  private readonly snapshots = new Map<number, ImageData>()

  constructor(
    private readonly host: ApngFrameHost,
    private readonly layerId: string,
    width: number,
    height: number,
  ) {
    this.canvas = globalThis.document.createElement('canvas')
    this.canvas.width = Math.max(1, Math.round(width))
    this.canvas.height = Math.max(1, Math.round(height))
  }

  /** 载入帧：预解码后绑定绘制源，并显示第一帧。 */
  public async load(frames: readonly ApngFrameSource[]): Promise<void> {
    /*
     * 同一份帧不重复载入。
     *
     * React 在开发模式下会双跑 effect，切换选中也会重新挂载组件；若每次都
     * `load()`，时间轴会被重置回第一帧——看起来就像"播到一半跳回开头"。
     */
    const key = `${frames.length}:${frames[0]?.url.slice(0, 64) ?? ''}:${this.canvas.width}x${this.canvas.height}`
    if (key === this.loadedKey) return
    this.loadedKey = key
    this.frames = frames
    this.compositedUpTo = -1
    this.snapshots.clear()
    this.images = await Promise.all(frames.map(async (frame) => {
      const image = new Image()
      image.src = frame.url
      try { await image.decode() } catch { /* 单帧失败画空白，不影响其余帧 */ }
      return image
    }))
    this.timeline = initialTimeline()
    this.host.bindLayerFrameCanvas?.(this.layerId, this.canvas)
    this.paint(0)
  }

  public get state(): ApngPlaybackState {
    return {
      index: this.timeline.index,
      frameCount: this.frames.length,
      playing: this.playing,
      rate: this.rate,
      loopCount: this.loopCount,
      durationMs: totalDurationMs(this.frames),
    }
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    listener(this.state)
    return () => { this.listeners.delete(listener) }
  }

  public play(): void {
    if (this.frames.length === 0 || this.playing) return
    if (this.timeline.ended) this.timeline = initialTimeline()
    this.playing = true
    this.lastTick = performance.now()
    this.emit()
    this.rafId = requestAnimationFrame(this.tick)
  }

  public pause(): void {
    if (!this.playing) return
    this.playing = false
    this.stopRaf()
    this.emit()
  }

  public toggle(): void {
    if (this.playing) this.pause()
    else this.play()
  }

  public seekFrame(index: number): void {
    if (this.frames.length === 0) return
    const clamped = Math.min(Math.max(0, Math.round(index)), this.frames.length - 1)
    let startMs = 0
    for (let i = 0; i < clamped; i += 1) startMs += Math.max(1, this.frames[i]!.durationMs)
    this.timeline = seekTimeline(this.frames, startMs)
    this.paint(this.timeline.index)
    this.emit()
  }

  public setRate(rate: number): void {
    this.rate = Number.isFinite(rate) && rate > 0 ? rate : 1
    this.emit()
  }

  public setLoopCount(count: number): void {
    this.loopCount = Number.isFinite(count) ? Math.max(1, Math.floor(count)) : Number.POSITIVE_INFINITY
    this.emit()
  }

  /** 停止播放并把图层换回文档里的静态图。 */
  public destroy(): void {
    this.playing = false
    this.stopRaf()
    this.listeners.clear()
    this.host.bindLayerFrameCanvas?.(this.layerId, null)
  }

  private tick = (): void => {
    if (!this.playing) return
    const now = performance.now()
    const delta = now - this.lastTick
    this.lastTick = now
    /*
     * maxSteps: 1 —— 每 tick 最多前进一帧。
     *
     * 主线程被占用（重绘、GC、其它面板计算）之后，累计时间可能跨过好几帧；
     * 一口气追上去就是肉眼可见的"跳帧"。宁可慢半拍，也不要跳。
     * delta 也夹住上限，避免切回标签页时按秒级时间追赶。
     */
    const stepDelta = Math.min(delta, 250)
    const next = advanceTimeline(this.timeline, this.frames, stepDelta, {
      rate: this.rate,
      loopCount: this.loopCount,
      maxSteps: 1,
    })
    const changed = next.index !== this.timeline.index
    const ended = next.ended && !this.timeline.ended
    this.timeline = next
    if (changed) this.paint(next.index)
    if (ended) {
      this.playing = false
      this.stopRaf()
      this.emit()
      return
    }
    // 只有真的换帧才通知 React：每 tick 都 setState 会让控制栏重渲染 60 次/秒。
    if (changed) this.emit()
    this.rafId = requestAnimationFrame(this.tick)
  }

  /**
   * 合成到第 index 帧。
   *
   * APNG 每帧只保存**变化的矩形**，并带 dispose/blend 指令；把子图当整图拉伸
   * 会让画面内容整体错位（表现为"象鼻子突然跳到别处"）。
   *
   * 逐帧顺序播放时只合成新增的那一帧；跳帧/回退时从第一帧重放，
   * 因为合成结果依赖之前每一帧的状态。
   */
  private paint(index: number): void {
    const context = this.canvas.getContext('2d')
    const target = Math.min(index, this.frames.length - 1)
    if (!context || target < 0) return
    /*
     * 解码器给出的每帧图片**已经是合成好的整图**（自然尺寸等于画布），
     * 帧元数据里的 x/y/width/height 只是"这一帧改了哪块"，不是绘制指令。
     * 若按那个矩形去缩放贴图，每帧都会被缩小并位移——只有首帧（矩形恰好是整幅）
     * 不受影响，看上去就是循环时"象突然放大一下"。
     */
    const image = this.images[target]
    if (image && image.naturalWidth === this.canvas.width && image.naturalHeight === this.canvas.height) {
      context.clearRect(0, 0, this.canvas.width, this.canvas.height)
      context.drawImage(image, 0, 0)
      this.compositedUpTo = target
      this.host.refreshLayerFrame?.(this.layerId)
      return
    }
    if (target === this.compositedUpTo + 1) {
      this.compositeStep(context, target)
    } else if (target === 0 && this.compositedUpTo === this.frames.length - 1) {
      /*
       * 循环回到第一帧：按普通帧处理，不要整块清空重画。
       *
       * 清空会留下一个"全透明"的中间状态；只要这一瞬间被渲染一帧，看到的就是
       * 画面闪一下。这里先按规则 dispose 最后一帧，再把第一帧叠上去——
       * 第一帧通常是整图（SOURCE），一次绘制就替换掉整块画布。
       */
      this.disposeFrame(context, this.frames[this.compositedUpTo]!, this.compositedUpTo)
      this.compositeStep(context, target)
    } else if (target !== this.compositedUpTo) {
      context.clearRect(0, 0, this.canvas.width, this.canvas.height)
      this.snapshots.clear()
      for (let frameIndex = 0; frameIndex <= target; frameIndex += 1) this.compositeStep(context, frameIndex)
    }
    this.compositedUpTo = target
    this.host.refreshLayerFrame?.(this.layerId)
  }

  /** 先执行上一帧的 dispose，再把这一帧按自己的偏移/混合方式画上。 */
  private compositeStep(context: CanvasRenderingContext2D, index: number): void {
    const frame = this.frames[index]
    const previous = index > 0 ? this.frames[index - 1] : undefined
    if (previous) this.disposeFrame(context, previous, index - 1)
    // dispose=PREVIOUS 的帧要先留底，下一帧才能还原。
    if (frame?.disposeOp === 2) {
      this.snapshots.set(index, context.getImageData(0, 0, this.canvas.width, this.canvas.height))
    }
    const image = this.images[index]
    if (!frame || !image) return
    const x = frame.x ?? 0
    const y = frame.y ?? 0
    const width = frame.width ?? image.naturalWidth
    const height = frame.height ?? image.naturalHeight
    /*
     * blend=SOURCE(0)：这一帧的矩形**整体替换**目标，先清空再画。
     * 否则子图里的透明像素会保留上一帧的残留，叠出重影。
     * blend=OVER(1)：正常叠加。
     */
    if (frame.blendOp === 0) context.clearRect(x, y, width, height)
    context.drawImage(image, x, y, width, height)
  }

  private disposeFrame(context: CanvasRenderingContext2D, frame: ApngFrameSource, index: number): void {
    if (frame.disposeOp === 1) {
      // BACKGROUND：把这一帧占用的矩形清空。
      context.clearRect(frame.x ?? 0, frame.y ?? 0, frame.width ?? 0, frame.height ?? 0)
    } else if (frame.disposeOp === 2) {
      const snapshot = this.snapshots.get(index)
      if (snapshot) context.putImageData(snapshot, 0, 0)
    }
  }

  private stopRaf(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
  }

  private emit(): void {
    const state = this.state
    for (const listener of [...this.listeners]) listener(state)
  }
}

/* ---------------- 模块级登记表：播放独立于选中 ---------------- */

const registry = new Map<string, ApngPlayback>()

export function getApngPlayback(layerId: string): ApngPlayback | undefined {
  return registry.get(layerId)
}

export function registerApngPlayback(layerId: string, playback: ApngPlayback): ApngPlayback {
  const previous = registry.get(layerId)
  if (previous && previous !== playback) previous.destroy()
  registry.set(layerId, playback)
  return playback
}

export function stopApngPlayback(layerId: string): void {
  registry.get(layerId)?.destroy()
  registry.delete(layerId)
}

/** 图层已不在文档里就停掉播放（删图层、换文档会走到这里）。 */
export function pruneApngPlayback(liveLayerIds: ReadonlySet<string>): void {
  for (const layerId of [...registry.keys()]) {
    if (!liveLayerIds.has(layerId)) stopApngPlayback(layerId)
  }
}

export function __resetApngPlaybackForTests(): void {
  for (const layerId of [...registry.keys()]) stopApngPlayback(layerId)
}
