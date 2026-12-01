import type { ViewportState } from '../../engine/types.js'

/**
 * 标尺区域占位（FIX-VIEWPORT-COORD 缺陷 B）。
 *
 * 左上两条标尺把画布容器切成"内容区 + 标尺区"：水平标尺高 `top`、垂直标尺宽 `left`。
 * **CSS 必须与此保持一致**（`src/react/styles.css` 的 `.canvasforge-ruler-horizontal { inset: 0 0 auto 28px }`、
 * `.canvasforge-ruler-vertical { inset: 16px auto 0 0 }`）；改这里时两处一起改。
 */
export const RULER_INSETS = { left: 28, right: 0, top: 16, bottom: 0 } as const

/**
 * 标尺刻度空间的**唯一**约定（缺陷 B 的根因修复）。
 *
 * `viewport.pan` 是**画布坐标**里文档原点的偏移：`screen = container + pan + document*zoom`，
 * 即 `pan` 已经包含 `RULER_INSETS`（`fitDocument`/`centerAtCurrentZoom` 都把 inset 算进 pan）。
 * 而标尺元素自身又被 inset 从容器左上角推开，刻度是相对标尺元素定位的 ——
 * 若直接把 `pan` 交给刻度计算，inset 会被记两遍，导致 0 刻度相对文档原点偏 (28, 16)。
 *
 * 这里把 pan 从画布坐标换算到标尺内容坐标（减一次 inset），刻度位置于是回到画布坐标，
 * 与 Leafer canvas（覆盖整个容器）使用同一套记法。
 */
export function rulerTickViewport(viewport: ViewportState, axis: 'x' | 'y'): ViewportState {
  const inset = axis === 'x' ? RULER_INSETS.left : RULER_INSETS.top
  const pan = axis === 'x' ? viewport.pan.x : viewport.pan.y
  return { zoom: viewport.zoom, pan: { x: pan - inset, y: 0 } }
}
