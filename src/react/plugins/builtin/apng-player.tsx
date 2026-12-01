import { useEffect, useRef, useState } from 'react'

import {
  advancePlaybackTime,
  frameIndexAtTime,
  frameStartTime,
  seekPlaybackTime,
  stepFrameTime,
  totalDurationMs,
} from '../../apng-player.js'
import { useI18n } from '../../../i18n/index.js'
import { computeTimelineLayout, playheadPercent, timelineTicks } from '../../apng-timeline.js'


/*
 * 播放器图标。
 *
 * 之前五个控制是文字按钮（播放/暂停/停止/上一帧/下一帧），一行看下来全是字，
 * 扫视成本高。播放控制是通用符号，用图标更快认出；文字改由 aria-label 与 title 保留，
 * 读屏与悬停提示不受影响。
 *
 * 尺寸与描边跟工具图标一致（20×20 / currentColor / 1.5）。
 */
function PlayIcon(): React.ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path d="M6 4.5 15 10 6 15.5V4.5Z" fill="currentColor" />
    </svg>
  )
}

function PauseIcon(): React.ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="5.5" y="4.5" width="3" height="11" fill="currentColor" />
      <rect x="11.5" y="4.5" width="3" height="11" fill="currentColor" />
    </svg>
  )
}

function StopIcon(): React.ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="5.5" y="5.5" width="9" height="9" fill="currentColor" />
    </svg>
  )
}

function PrevFrameIcon(): React.ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path d="M13 4.5 6.5 10 13 15.5V4.5Z" fill="currentColor" />
      <rect x="4" y="4.5" width="1.6" height="11" fill="currentColor" />
    </svg>
  )
}

function NextFrameIcon(): React.ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path d="M7 4.5 13.5 10 7 15.5V4.5Z" fill="currentColor" />
      <rect x="14.4" y="4.5" width="1.6" height="11" fill="currentColor" />
    </svg>
  )
}


export interface ApngPlayerFrame {
  readonly index: number
  readonly url: string
  readonly durationMs: number
  readonly width: number
  readonly height: number
}

/** E6-APNG-02：面板内 APNG 预览舞台 / 播放控制 / 帧画廊（不修改文档）。 */
export function ApngPlayer({ frames, selectedFrame, onSelectFrame }: {
  readonly frames: readonly ApngPlayerFrame[]
  readonly selectedFrame?: number | null
  readonly onSelectFrame?: (index: number) => void
}): React.ReactNode {
  const { t } = useI18n()
  const total = totalDurationMs(frames)
  const [timeMs, setTimeMs] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const lastTickRef = useRef(0)
  const timelineRef = useRef<HTMLDivElement | null>(null)
  const draggingRef = useRef(false)
  const pressRef = useRef<{ index: number; startX: number; moved: boolean } | null>(null)

  useEffect(() => {
    setTimeMs(0)
    setPlaying(false)
  }, [frames])

  useEffect(() => {
    if (!playing || total <= 0) return
    lastTickRef.current = performance.now()
    const interval = window.setInterval(() => {
      const now = performance.now()
      const delta = Math.max(0, now - lastTickRef.current)
      lastTickRef.current = now
      setTimeMs((current) => advancePlaybackTime(current, delta, speed, total))
    }, 40)
    return () => window.clearInterval(interval)
  }, [playing, speed, total])

  if (frames.length === 0) return null
  const currentIndex = frameIndexAtTime(frames, timeMs)

  useEffect(() => {
    onSelectFrame?.(currentIndex)
  }, [currentIndex, onSelectFrame])
  const timeline = computeTimelineLayout(frames, 320, 16)
  const ticks = timelineTicks(total, 4)
  const seekAtClientX = (clientX: number): void => {
    const rect = timelineRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0 || total <= 0) return
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    setPlaying(false)
    setTimeMs(seekPlaybackTime(ratio * total, total))
  }
  const current = frames[currentIndex] ?? frames[0]!
  const stop = (): void => { setPlaying(false); setTimeMs(0) }
  const step = (delta: number): void => {
    setPlaying(false)
    setTimeMs(stepFrameTime(frames, currentIndex, delta))
  }

  return (
    <div className="canvasforge-apng-player" data-canvasforge-apng-player data-canvasforge-apng-current-frame={currentIndex} data-canvasforge-apng-selected-frame={selectedFrame ?? currentIndex}>
      <img
        className="canvasforge-apng-stage"
        data-canvasforge-apng-stage
        data-canvasforge-apng-current-frame={currentIndex}
        data-canvasforge-apng-selected-frame={selectedFrame ?? currentIndex}
        src={current.url}
        alt=""
        draggable={false}
      />
      <div className="canvasforge-apng-controls">
        <button
          type="button"
          data-canvasforge-apng-action="play"
          disabled={playing || total <= 0}
          aria-label={t('panel.canvasforge.builtin.properties.apng.player.play')}
          title={t('panel.canvasforge.builtin.properties.apng.player.play')}
          onClick={() => { setPlaying(true) }}
        >
          <PlayIcon />
        </button>
        <button
          type="button"
          data-canvasforge-apng-action="pause"
          disabled={!playing}
          aria-label={t('panel.canvasforge.builtin.properties.apng.player.pause')}
          title={t('panel.canvasforge.builtin.properties.apng.player.pause')}
          onClick={() => { setPlaying(false) }}
        >
          <PauseIcon />
        </button>
        <button
          type="button"
          data-canvasforge-apng-action="stop"
          aria-label={t('panel.canvasforge.builtin.properties.apng.player.stop')}
          title={t('panel.canvasforge.builtin.properties.apng.player.stop')}
          onClick={stop}
        >
          <StopIcon />
        </button>
        <button
          type="button"
          data-canvasforge-apng-action="prev"
          aria-label={t('panel.canvasforge.builtin.properties.apng.player.prev')}
          title={t('panel.canvasforge.builtin.properties.apng.player.prev')}
          onClick={() => step(-1)}
        >
          <PrevFrameIcon />
        </button>
        <button
          type="button"
          data-canvasforge-apng-action="next"
          aria-label={t('panel.canvasforge.builtin.properties.apng.player.next')}
          title={t('panel.canvasforge.builtin.properties.apng.player.next')}
          onClick={() => step(1)}
        >
          <NextFrameIcon />
        </button>
        <label className="canvasforge-apng-speed">
          <span>{t('panel.canvasforge.builtin.properties.apng.player.speed')}</span>
          <select data-canvasforge-apng-speed value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
            <option value="0.5">{t('panel.canvasforge.builtin.properties.apng.player.speedHalf')}</option>
            <option value="1">{t('panel.canvasforge.builtin.properties.apng.player.speedOne')}</option>
            <option value="2">{t('panel.canvasforge.builtin.properties.apng.player.speedTwo')}</option>
          </select>
        </label>
      </div>
      <input
        className="canvasforge-apng-seek"
        data-canvasforge-apng-seek
        type="range"
        min={0}
        max={Math.max(0, total - 0.001)}
        step={1}
        value={timeMs}
        aria-label={t('panel.canvasforge.builtin.properties.apng.player.seek')}
        onChange={(event) => {
          setPlaying(false)
          setTimeMs(seekPlaybackTime(Number(event.target.value), total))
        }}
      />
      <div className="canvasforge-apng-time" data-canvasforge-apng-time data-canvasforge-apng-current-time={timeMs}>
        {t('panel.canvasforge.builtin.properties.apng.player.time', { current: Math.round(timeMs), total: Math.round(total) })}
      </div>
      <div
        ref={timelineRef}
        className="canvasforge-apng-timeline"
        data-canvasforge-apng-timeline
        data-canvasforge-apng-scrub
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture?.(event.pointerId)
          if (!pressRef.current) {
            draggingRef.current = true
            seekAtClientX(event.clientX)
          }
        }}
        onPointerMove={(event) => {
          if (pressRef.current) {
            if (Math.abs(event.clientX - pressRef.current.startX) > 3) pressRef.current.moved = true
            if (pressRef.current.moved) seekAtClientX(event.clientX)
            return
          }
          if (draggingRef.current) seekAtClientX(event.clientX)
        }}
        onPointerUp={() => {
          const press = pressRef.current
          if (press && !press.moved) {
            setPlaying(false)
            setTimeMs(frameStartTime(frames, press.index))
          }
          pressRef.current = null
          draggingRef.current = false
        }}
        onPointerCancel={() => { pressRef.current = null; draggingRef.current = false }}
      >
        <div className="canvasforge-apng-track" style={{ position: 'relative', display: 'flex', height: 34 }}>
          {frames.map((frame) => (
            <button
              key={frame.index}
              type="button"
              className="canvasforge-apng-clip"
              data-canvasforge-apng-clip={frame.index}
              data-active={frame.index === currentIndex ? 'true' : 'false'}
              data-selected={frame.index === (selectedFrame ?? currentIndex) ? 'true' : 'false'}
              title={t('panel.canvasforge.builtin.properties.apng.player.frame', { index: frame.index + 1 })}
              style={{ flexGrow: Math.max(1, frame.durationMs), flexBasis: 0, minWidth: 16, position: 'relative' }}
              onPointerDown={(event) => { event.stopPropagation(); setPlaying(false); setTimeMs(frameStartTime(frames, frame.index)) }}
              onClick={() => { setPlaying(false); setTimeMs(frameStartTime(frames, frame.index)) }}
            >
              <img src={frame.url} alt="" draggable={false} />
              <span>{frame.index + 1}</span>
            </button>
          ))}
          <div className="canvasforge-apng-playhead" data-canvasforge-apng-playhead data-canvasforge-apng-playhead-percent={playheadPercent(timeMs, total)} style={{ left: `${playheadPercent(timeMs, total)}%` }} />
        </div>
        <div className="canvasforge-apng-ticks">
          {ticks.map((tick) => (
            <span key={tick.timeMs} data-canvasforge-apng-tick={tick.timeMs} style={{ left: `${tick.percent}%` }}>{tick.label}</span>
          ))}
        </div>
      </div>
      <div className="canvasforge-apng-gallery" data-canvasforge-apng-gallery>
        {frames.map((frame) => (
          <button
            key={frame.index}
            type="button"
            className="canvasforge-apng-thumb"
            data-canvasforge-apng-thumb={frame.index}
            data-active={frame.index === currentIndex ? 'true' : 'false'}
            data-selected={frame.index === (selectedFrame ?? currentIndex) ? 'true' : 'false'}
            aria-label={t('panel.canvasforge.builtin.properties.apng.player.frame', { index: frame.index + 1 })}
            onClick={() => { setPlaying(false); setTimeMs(frameStartTime(frames, frame.index)) }}
          >
            <img src={frame.url} alt="" draggable={false} />
          </button>
        ))}
      </div>
    </div>
  )
}
