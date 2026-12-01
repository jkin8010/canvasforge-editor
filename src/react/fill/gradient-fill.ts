/**
 * FILL-GRADIENT-01：线性/径向渐变填充的 PNG 生成（浏览器 canvas）。
 *
 * 与填充图层契约一致：输出**画布尺寸**的 PNG data URL；纯函数解析/几何校验可单测，
 * 实际 canvas 编码仅在浏览器执行。确定性：同输入（含 stop 排序）同输出。
 */
import { normalizeFillColor } from './fill-document.js'

export type GradientKind = 'linear' | 'radial'

export interface GradientStopInput {
  readonly offset: number
  readonly color: string
}

export interface NormalizedGradientStop {
  readonly offset: number
  readonly color: string
}

export interface GradientPoint {
  readonly x: number
  readonly y: number
}

export interface CreateGradientFillFromPointsInput {
  readonly kind: GradientKind
  readonly width: number
  readonly height: number
  readonly stops: readonly GradientStopInput[]
  /** 起点（画布像素；径向=圆心）。 */
  readonly start: GradientPoint
  /** 终点（画布像素；径向=半径终点）。 */
  readonly end: GradientPoint
}

export interface CreateGradientFillInput {
  readonly kind: GradientKind
  readonly width: number
  readonly height: number
  readonly stops: readonly GradientStopInput[]
  /** 线性角度（CSS 语义：0deg 向上，90deg 向右）；默认 90。 */
  readonly angle?: number
  /** 径向中心（归一化 0–1）；默认 {0.5,0.5}。 */
  readonly center?: { readonly x: number; readonly y: number }
  /** 径向半径（相对画布长边；默认 0.5）。 */
  readonly radius?: number
}

/** 校验/排序 2–4 个 stop；非法 offset/颜色返回 null。 */
export function normalizeGradientStops(stops: readonly GradientStopInput[]): readonly NormalizedGradientStop[] | null {
  if (stops.length < 2 || stops.length > 4) return null
  const normalized: NormalizedGradientStop[] = []
  for (const stop of stops) {
    if (!Number.isFinite(stop.offset) || stop.offset < 0 || stop.offset > 1) return null
    const color = normalizeFillColor(stop.color)
    if (!color) return null
    normalized.push({ offset: stop.offset, color })
  }
  return normalized.slice().sort((left, right) => left.offset - right.offset)
}

/** FILL-UI-01：UI 用严格校验：2–4 stops、offset 唯一且 0–1、颜色合法。 */
export function validateFillGradientStops(stops: readonly GradientStopInput[]):
  | { readonly ok: true; readonly stops: readonly NormalizedGradientStop[] }
  | { readonly ok: false; readonly reason: 'count' | 'offset' | 'duplicate' | 'color' } {
  if (stops.length < 2 || stops.length > 4) return { ok: false, reason: 'count' }
  const seen = new Set<number>()
  const normalized: NormalizedGradientStop[] = []
  for (const stop of stops) {
    if (!Number.isFinite(stop.offset) || stop.offset < 0 || stop.offset > 1) return { ok: false, reason: 'offset' }
    if (seen.has(stop.offset)) return { ok: false, reason: 'duplicate' }
    seen.add(stop.offset)
    const color = normalizeFillColor(stop.color)
    if (!color) return { ok: false, reason: 'color' }
    normalized.push({ offset: stop.offset, color })
  }
  return { ok: true, stops: normalized.slice().sort((left, right) => left.offset - right.offset) }
}

/** 线性渐变起止点（文档/画布像素坐标；CSS 0deg 向上）。 */
export function linearGradientLine(
  width: number,
  height: number,
  angle = 90,
): { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } {
  const radians = ((Number.isFinite(angle) ? angle : 90) * Math.PI) / 180
  const dx = Math.sin(radians)
  const dy = -Math.cos(radians)
  const half = Math.abs(dx) * width / 2 + Math.abs(dy) * height / 2
  const cx = width / 2
  const cy = height / 2
  return { x0: cx - dx * half, y0: cy - dy * half, x1: cx + dx * half, y1: cy + dy * half }
}

export function radialGradientGeometry(
  width: number,
  height: number,
  center: { readonly x: number; readonly y: number } = { x: 0.5, y: 0.5 },
  radius = 0.5,
): { readonly cx: number; readonly cy: number; readonly r: number } | null {
  if (!Number.isFinite(center.x) || !Number.isFinite(center.y) || center.x < 0 || center.x > 1 || center.y < 0 || center.y > 1) return null
  if (!Number.isFinite(radius) || radius <= 0) return null
  return { cx: width * center.x, cy: height * center.y, r: radius * Math.max(width, height) }
}

/** 点渐变几何：线性端点直通，径向圆心=start、半径=distance(start,end)（最小 0.5）。 */
export function gradientFromPointsGeometry(
  kind: GradientKind,
  start: GradientPoint,
  end: GradientPoint,
): { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number; readonly radius: number } | null {
  if (![start.x, start.y, end.x, end.y].every(Number.isFinite)) return null
  const distance = Math.hypot(end.x - start.x, end.y - start.y)
  if (kind === 'linear') {
    if (distance < 0.01) return null
    return { x0: start.x, y0: start.y, x1: end.x, y1: end.y, radius: 0 }
  }
  if (kind === 'radial') return { x0: start.x, y0: start.y, x1: end.x, y1: end.y, radius: Math.max(0.5, distance) }
  return null
}

function paintGradient(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  stops: readonly NormalizedGradientStop[],
  gradient: CanvasGradient,
): string {
  for (const stop of stops) gradient.addColorStop(stop.offset, stop.color)
  context.fillStyle = gradient
  context.fillRect(0, 0, width, height)
  return context.canvas.toDataURL('image/png')
}

/** 生成填充用渐变 PNG；无 DOM/canvas 或输入非法时返回 null。 */
export function createGradientFillDataUrl(input: CreateGradientFillInput): string | null {
  const width = Math.max(1, Math.round(input.width))
  const height = Math.max(1, Math.round(input.height))
  const stops = normalizeGradientStops(input.stops)
  if (!stops || typeof document === 'undefined') return null
  if (input.kind !== 'linear' && input.kind !== 'radial') return null
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return null
  if (input.kind === 'linear') {
    const line = linearGradientLine(width, height, input.angle)
    return paintGradient(context, width, height, stops, context.createLinearGradient(line.x0, line.y0, line.x1, line.y1))
  }
  const geometry = radialGradientGeometry(width, height, input.center, input.radius)
  if (!geometry) return null
  return paintGradient(context, width, height, stops, context.createRadialGradient(geometry.cx, geometry.cy, 0, geometry.cx, geometry.cy, geometry.r))
}

/**
 * FILL-GRADIENT-02：任意 start/end 点的渐变 PNG。
 * - linear：createLinearGradient(start,end)，canvas 在两端外自然 clamp 为端点色；
 * - radial：圆心=start、半径=max(0.5,distance)，圆外 clamp 终点色；
 * - 起点==终点/非有限值 ⇒ null（不写文档）。
 */
export function createGradientFillDataUrlFromPoints(input: CreateGradientFillFromPointsInput): string | null {
  const width = Math.max(1, Math.round(input.width))
  const height = Math.max(1, Math.round(input.height))
  const stops = normalizeGradientStops(input.stops)
  if (!stops || typeof document === 'undefined') return null
  const geometry = gradientFromPointsGeometry(input.kind, input.start, input.end)
  if (!geometry) return null
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return null
  if (input.kind === 'linear') {
    return paintGradient(context, width, height, stops, context.createLinearGradient(geometry.x0, geometry.y0, geometry.x1, geometry.y1))
  }
  return paintGradient(context, width, height, stops, context.createRadialGradient(geometry.x0, geometry.y0, 0, geometry.x0, geometry.y0, geometry.radius))
}

/** CSS 预览（不参与文档/导出；仅 UI swatch）。 */
export function gradientPreviewCss(input: Pick<CreateGradientFillInput, 'kind' | 'stops' | 'angle' | 'center' | 'radius'>): string {
  const stops = normalizeGradientStops(input.stops)
  if (!stops) return 'transparent'
  const colors = stops.map((stop) => `${stop.color} ${Math.round(stop.offset * 100)}%`).join(', ')
  if (input.kind === 'linear') return `linear-gradient(${Number.isFinite(input.angle) ? input.angle : 90}deg, ${colors})`
  const center = input.center ?? { x: 0.5, y: 0.5 }
  const radius = (input.radius ?? 0.5) * 100
  return `radial-gradient(circle at ${center.x * 100}% ${center.y * 100}%, ${colors}, transparent ${radius}%)`
}
