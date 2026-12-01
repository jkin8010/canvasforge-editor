import type { LayerSize, NormalizedPoint, Transform } from '../document/types.js'
import type { LegacyRecord } from './types.js'

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function nonNegativeNumber(value: unknown, fallback = 0): number {
  const number = finiteNumber(value, fallback)
  return number >= 0 ? number : fallback
}

function origin(value: unknown, start: string, end: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.min(1, Math.max(0, value))
  }
  if (value === end) return 1
  if (value === 'center') return 0.5
  if (value === start || value === undefined || value === null) return 0
  return 0
}

export function legacyPivot(record: LegacyRecord): NormalizedPoint {
  return {
    x: origin(record.originX, 'left', 'right'),
    y: origin(record.originY, 'top', 'bottom'),
  }
}

export function legacyLayerSize(record: LegacyRecord): LayerSize {
  const radius = nonNegativeNumber(record.radius)
  const rx = nonNegativeNumber(record.rx)
  const ry = nonNegativeNumber(record.ry)

  return {
    width: nonNegativeNumber(record.width, radius > 0 ? radius * 2 : rx * 2),
    height: nonNegativeNumber(record.height, radius > 0 ? radius * 2 : ry * 2),
  }
}

export function legacyTransform(record: LegacyRecord): Transform {
  return {
    x: finiteNumber(record.left, 0),
    y: finiteNumber(record.top, 0),
    scaleX: finiteNumber(record.scaleX, 1),
    scaleY: finiteNumber(record.scaleY, 1),
    rotation: finiteNumber(record.angle, 0),
    skewX: finiteNumber(record.skewX, 0),
    skewY: finiteNumber(record.skewY, 0),
    flipX: record.flipX === true,
    flipY: record.flipY === true,
    pivot: legacyPivot(record),
  }
}
