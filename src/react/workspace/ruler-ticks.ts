import type { ViewportState } from '../../engine/types.js'

export interface RulerTick {
  position: number
  value: number
  major: boolean
}

function niceStep(rawStep: number): number {
  const exponent = Math.floor(Math.log10(rawStep))
  const base = 10 ** exponent
  const normalized = rawStep / base
  const multiplier = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10
  return multiplier * base
}

export function createRulerTicks(
  viewport: ViewportState,
  length: number,
): readonly RulerTick[] {
  if (!Number.isFinite(length) || length <= 0 || viewport.zoom <= 0) return []

  const majorStep = niceStep(72 / viewport.zoom)
  const minorCount = majorStep * viewport.zoom / 8 >= 1 ? 10 : 5
  const minorStep = majorStep / minorCount
  const start = Math.floor((-viewport.pan.x / viewport.zoom) / minorStep) - 1
  const end = Math.ceil(((length - viewport.pan.x) / viewport.zoom) / minorStep) + 1
  const ticks: RulerTick[] = []

  for (let index = start; index <= end; index += 1) {
    const value = index * minorStep
    const position = value * viewport.zoom + viewport.pan.x
    if (position < -1 || position > length + 1) continue
    const major = Math.abs(value / majorStep - Math.round(value / majorStep)) < 1e-7
    ticks.push({ position, value, major })
  }
  return ticks
}

export function formatRulerValue(value: number): string {
  if (Math.abs(value) < 0.0001) return '0'
  return Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, '')
}
