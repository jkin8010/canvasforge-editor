import type { ViewportState } from '../../engine/types.js'
import { createRulerTicks, formatRulerValue } from './ruler-ticks.js'
import { rulerTickViewport } from './ruler-insets.js'

function stopRulerEvent(event: React.SyntheticEvent): void {
  event.stopPropagation()
}

export function Rulers({
  viewport,
  width,
  height,
}: {
  viewport: ViewportState
  width: number
  height: number
}): React.ReactNode {
  // 刻度位置必须与 Leafer 画布使用同一套记法（画布坐标）：标尺元素自身被
  // RULER_INSETS 推开，所以这里把 pan 换算到标尺内容坐标，否则 inset 被记两遍，
  // 0 刻度会相对文档原点偏 (28, 16)。见 `ruler-insets.ts`。
  const horizontalTicks = createRulerTicks(rulerTickViewport(viewport, 'x'), width)
  const verticalTicks = createRulerTicks(rulerTickViewport(viewport, 'y'), height)
  return (
    <>
      <div
        className="canvasforge-ruler canvasforge-ruler-horizontal"
        aria-hidden="true"
        onClick={stopRulerEvent}
        onPointerDown={stopRulerEvent}
        onPointerMove={stopRulerEvent}
        onPointerUp={stopRulerEvent}
        onWheel={stopRulerEvent}
      >
        {horizontalTicks.map((tick) => (
          <span
            className={tick.major ? 'canvasforge-ruler-tick canvasforge-ruler-major' : 'canvasforge-ruler-tick'}
            key={`h-${tick.value}`}
            style={{ left: tick.position }}
          >
            {tick.major && <b>{formatRulerValue(tick.value)}</b>}
          </span>
        ))}
      </div>
      <div
        className="canvasforge-ruler canvasforge-ruler-vertical"
        aria-hidden="true"
        onClick={stopRulerEvent}
        onPointerDown={stopRulerEvent}
        onPointerMove={stopRulerEvent}
        onPointerUp={stopRulerEvent}
        onWheel={stopRulerEvent}
      >
        {verticalTicks.map((tick) => (
          <span
            className={tick.major ? 'canvasforge-ruler-tick canvasforge-ruler-major' : 'canvasforge-ruler-tick'}
            key={`v-${tick.value}`}
            style={{ top: tick.position }}
          >
            {tick.major && <b>{formatRulerValue(tick.value)}</b>}
          </span>
        ))}
      </div>
    </>
  )
}
