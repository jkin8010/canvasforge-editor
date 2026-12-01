import { useEffect, useRef, useState } from 'react'

import type { EditorDocument } from '../../core/index.js'
import { apngFrameDataUrl } from '../../processor/apng-frame-types.js'
import { useEditor } from '../editor/editor-context.js'
import { useI18n } from '../../i18n/index.js'
import {
  ApngPlayback,
  getApngPlayback,
  registerApngPlayback,
  type ApngPlaybackState,
} from '../apng/apng-playback.js'

/**
 * 画布上的 APNG 控制栏。
 *
 * 画面由**模块级的播放实例**驱动（图层的绘制源指向它自己的 canvas），
 * 所以取消选中、切换文档都不会打断动画。组件只做两件事：解码帧交给实例、
 * 在图层上叠一条控制栏。指针不落在栏上时整块让透。
 */

interface ApngCanvasPlayerProps {
  readonly document: EditorDocument
  readonly layerId: string
  readonly viewport: { readonly zoom: number; readonly pan: { readonly x: number; readonly y: number } }
  readonly bounds: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
}

const SPEED_OPTIONS = [0.25, 0.5, 1, 2] as const
const LOOP_OPTIONS = ['keep', 'infinite', '1', '2', '3', '5'] as const
type LoopSelection = (typeof LOOP_OPTIONS)[number]

function PlayGlyph(): React.ReactNode {
  return (
    <svg width="11" height="11" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path d="M6 4.5 15 10 6 15.5V4.5Z" fill="currentColor" />
    </svg>
  )
}

function PauseGlyph(): React.ReactNode {
  return (
    <svg width="11" height="11" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="5.5" y="4.5" width="3" height="11" fill="currentColor" />
      <rect x="11.5" y="4.5" width="3" height="11" fill="currentColor" />
    </svg>
  )
}

export function ApngCanvasPlayer({ document, layerId, viewport, bounds }: ApngCanvasPlayerProps): React.ReactNode {
  const { t } = useI18n()
  const { processor, engine } = useEditor()
  const layer = document.layers[layerId]
  const asset = layer && layer.type === 'image' ? document.assets[layer.assetId] : undefined
  const assetId = asset?.id

  const [frames, setFrames] = useState<readonly { url: string; durationMs: number }[]>([])
  const [state, setState] = useState<ApngPlaybackState | null>(null)
  const [loopSelection, setLoopSelection] = useState<LoopSelection>('keep')
  const [hovering, setHovering] = useState(false)
  /** 正在拖动图层：期间不显示控制栏。 */
  const [dragging, setDragging] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const controlsRef = useRef<HTMLDivElement | null>(null)
  const hideTimerRef = useRef<number | undefined>(undefined)
  const assetRef = useRef(asset)
  assetRef.current = asset

  /*
   * 解码一次即可：同一资产的帧不会在播放过程中变化。
   * 依赖只放 assetId —— 拖动会重建 document.assets，按对象身份做依赖会把帧清空。
   */
  useEffect(() => {
    let cancelled = false
    const current = assetRef.current
    setFrames([])
    if (!current || current.mimeType !== 'image/png') return
    if (!processor?.apngFrames || !processor.capabilities.has('apng-frames')) return
    void (async () => {
      try {
        const { AssetResolver } = await import('../../core/assets/index.js')
        const resolved = await new AssetResolver().resolve(current)
        if (cancelled || !resolved.blob) return
        const decoded = await processor!.apngFrames!({
          source: { blob: resolved.blob, width: current.width ?? 1, height: current.height ?? 1, mimeType: current.mimeType },
        })
        if (cancelled || !decoded.ok || !decoded.animated) return
        setFrames(decoded.frames.map((frame) => ({
          url: apngFrameDataUrl(frame),
          durationMs: Math.max(20, frame.durationMs),
          // 帧是**变化子区域**：必须带上偏移与合成方式，否则会被当成整图拉伸。
          x: frame.x,
          y: frame.y,
          width: frame.width,
          height: frame.height,
          disposeOp: frame.disposeOp,
          blendOp: frame.blendOp,
        })))
      } catch {
        // 解码失败就不播放：画布上的静态图仍然可用。
      }
    })()
    return () => { cancelled = true }
  }, [assetId, processor])

  /*
   * 登记播放实例。
   *
   * 实例放在模块级（见 apng-playback），所以本组件卸载时**不销毁它**：
   * 取消选中后动画继续，直到用户点暂停或图层被删。
   */
  useEffect(() => {
    if (frames.length === 0) return
    let playback = getApngPlayback(layerId)
    if (!playback) {
      playback = registerApngPlayback(layerId, new ApngPlayback(engine as never, layerId, asset?.width ?? 1, asset?.height ?? 1))
    }
    void playback.load(frames).then(() => playback!.play())
    return playback.subscribe(setState)
  }, [frames, layerId, engine, asset?.width, asset?.height])

  /*
   * 控制栏显隐：指针在图层内、在控制栏上、或控制栏持有焦点时保持显示；
   * 离开后延迟 400ms 再收起，免得刚摸到滑块就消失。
   */
  useEffect(() => {
    const inside = (element: HTMLElement | null, event: PointerEvent): boolean => {
      if (!element) return false
      const rect = element.getBoundingClientRect()
      return event.clientX >= rect.left && event.clientX <= rect.right
        && event.clientY >= rect.top && event.clientY <= rect.bottom
    }
    /*
     * 拖动图层时不显示控制栏。
     *
     * 按下鼠标本身不算拖动（点一下选中还要用栏），移动超过几像素才判定为拖动；
     * 阈值取小一点，是因为用户一旦开始拖，栏就该立刻让开，别等到明显移动。
     */
    let pressedAt: { x: number; y: number } | null = null
    const onMove = (event: PointerEvent): void => {
      if (pressedAt && (Math.abs(event.clientX - pressedAt.x) > 3 || Math.abs(event.clientY - pressedAt.y) > 3)) {
        setDragging(true)
      }
      const overLayer = inside(containerRef.current, event)
      const overBar = inside(controlsRef.current, event)
      const barFocused = Boolean(controlsRef.current?.contains(globalThis.document.activeElement))
      if (overLayer || overBar || barFocused) {
        window.clearTimeout(hideTimerRef.current)
        setHovering(true)
        return
      }
      window.clearTimeout(hideTimerRef.current)
      hideTimerRef.current = window.setTimeout(() => { setHovering(false) }, 400)
    }
    const onDown = (event: PointerEvent): void => {
      // 只有按在图层上才开始计拖动；按在控制栏上不算。
      if (event.button !== 0 || inside(controlsRef.current, event)) return
      if (inside(containerRef.current, event)) pressedAt = { x: event.clientX, y: event.clientY }
    }
    const onUp = (): void => {
      pressedAt = null
      setDragging(false)
    }
    window.addEventListener('pointerdown', onDown, { passive: true })
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerup', onUp, { passive: true })
    window.addEventListener('pointercancel', onUp, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.clearTimeout(hideTimerRef.current)
    }
  }, [])

  if (!state || state.frameCount === 0) return null

  const screen = {
    left: bounds.left * viewport.zoom + viewport.pan.x,
    top: bounds.top * viewport.zoom + viewport.pan.y,
    width: (bounds.right - bounds.left) * viewport.zoom,
    height: (bounds.bottom - bounds.top) * viewport.zoom,
  }

  return (
    <div
      ref={containerRef}
      className="canvasforge-apng-player"
      data-canvasforge-apng-canvas-player
      data-canvasforge-apng-playing={state.playing ? 'true' : 'false'}
      data-canvasforge-apng-frame={state.index}
      data-canvasforge-apng-frame-count={state.frameCount}
      style={{ left: screen.left, top: screen.top, width: screen.width, height: screen.height }}
    >
      {/*
        画面由播放实例绘制到图层的 canvas 上；这里只留控制栏，
        整块让指针穿透，画布交互不受影响。
      */}
      <div
        ref={controlsRef}
        className="canvasforge-apng-player-controls"
        data-canvasforge-apng-player-controls
        data-visible={hovering && !dragging ? 'true' : 'false'}
        data-canvasforge-apng-dragging={dragging ? 'true' : 'false'}
        onPointerEnter={() => {
          window.clearTimeout(hideTimerRef.current)
          setHovering(true)
        }}
      >
        <div className="canvasforge-apng-player-row canvasforge-apng-player-scrub">
          <input
            type="range"
            data-canvasforge-apng-player-seek
            min={0}
            max={Math.max(0, state.frameCount - 1)}
            step={1}
            value={state.index}
            aria-label={t('panel.canvasforge.builtin.properties.apng.player.seek')}
            onChange={(event) => {
              const playback = getApngPlayback(layerId)
              playback?.pause()
              playback?.seekFrame(Number(event.target.value))
            }}
          />
        </div>
        <div className="canvasforge-apng-player-row">
          <button
            type="button"
            data-canvasforge-apng-player-action="toggle"
            aria-label={state.playing ? t('panel.canvasforge.builtin.properties.apng.player.pause') : t('panel.canvasforge.builtin.properties.apng.player.play')}
            onClick={() => getApngPlayback(layerId)?.toggle()}
          >
            {state.playing ? <PauseGlyph /> : <PlayGlyph />}
          </button>
          <span className="canvasforge-apng-player-count">{state.index + 1}/{state.frameCount}</span>
          <span className="canvasforge-apng-player-total">{(state.durationMs / 1000).toFixed(1)}s</span>
          <select
            data-canvasforge-apng-player-speed
            value={state.rate}
            aria-label={t('panel.canvasforge.builtin.properties.apng.player.speed')}
            onChange={(event) => getApngPlayback(layerId)?.setRate(Number(event.target.value))}
          >
            {SPEED_OPTIONS.map((option) => <option key={option} value={option}>{option}×</option>)}
          </select>
          <select
            data-canvasforge-apng-player-loop
            value={loopSelection}
            aria-label={t('panel.canvasforge.builtin.properties.apng.export.loop')}
            onChange={(event) => {
              const next = event.target.value as LoopSelection
              setLoopSelection(next)
              getApngPlayback(layerId)?.setLoopCount(next === 'keep' || next === 'infinite' ? Infinity : Number(next))
            }}
          >
            {LOOP_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option === 'keep'
                  ? t('panel.canvasforge.builtin.properties.apng.export.keep')
                  : option === 'infinite'
                    ? t('panel.canvasforge.builtin.properties.apng.export.infinite')
                    : t('panel.canvasforge.builtin.properties.apng.export.loopTimes', { count: option })}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  )
}
