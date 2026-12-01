import type { GuideDefinition } from './types.js'

export const DEFAULT_GRID_SIZE = 10
export const DEFAULT_SNAP_DISTANCE = 8
export const MIN_LAYER_SCALE = 0.01
export const MAX_LAYER_SCALE = 100
export const MAX_SKEW_DEGREES = 89

export interface TransformConstraintInput {
  x: number
  y: number
  width: number
  height: number
  scaleX: number
  scaleY: number
  canvasWidth: number
  canvasHeight: number
  guides?: readonly GuideDefinition[]
  gridSize?: number
  snapDistance?: number
  /** Disable position snapping when a higher-level transform owns the group delta. */
  snap?: boolean
}

export interface ConstrainedTransform {
  x: number
  y: number
  scaleX: number
  scaleY: number
}

export function constrainTransform(input: TransformConstraintInput): ConstrainedTransform {
  const scaleX = clampScale(input.scaleX)
  const scaleY = clampScale(input.scaleY)
  const width = Math.abs(finite(input.width, 0) * scaleX)
  const height = Math.abs(finite(input.height, 0) * scaleY)
  const x = finite(input.x, 0)
  const y = finite(input.y, 0)
  const snapDistance = Math.max(0, finite(input.snapDistance ?? Number.NaN, DEFAULT_SNAP_DISTANCE))
  const gridSize = finite(input.gridSize ?? Number.NaN, DEFAULT_GRID_SIZE)

  return {
    x: input.snap === false ? x : snapAxis(x, width, finite(input.canvasWidth, 0), input.guides ?? [], 'vertical', gridSize, snapDistance),
    y: input.snap === false ? y : snapAxis(y, height, finite(input.canvasHeight, 0), input.guides ?? [], 'horizontal', gridSize, snapDistance),
    scaleX,
    scaleY,
  }
}

export function clampScale(value: number): number {
  if (!Number.isFinite(value)) return 1
  const sign = value < 0 ? -1 : 1
  return sign * Math.min(MAX_LAYER_SCALE, Math.max(MIN_LAYER_SCALE, Math.abs(value)))
}

/** Keep rotation representable without forcing a user-entered angle to wrap. */
export function finiteAngle(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback
}

/** Prevent skew from reaching the tan() singularity at +/- 90 degrees. */
export function clampSkew(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(MAX_SKEW_DEGREES, Math.max(-MAX_SKEW_DEGREES, value))
}

function snapAxis(
  position: number,
  size: number,
  canvasSize: number,
  guides: readonly GuideDefinition[],
  orientation: GuideDefinition['orientation'],
  gridSize: number,
  snapDistance: number,
): number {
  const anchors = [position, position + size / 2, position + size]
  const targets = [0, canvasSize / 2, canvasSize]
  for (const guide of guides) {
    if (guide.orientation === orientation && Number.isFinite(guide.position)) targets.push(guide.position)
  }
  if (gridSize > 0) {
    for (const anchor of anchors) targets.push(Math.round(anchor / gridSize) * gridSize)
  }

  let best = position
  let bestDistance = snapDistance + Number.EPSILON
  for (const anchor of anchors) {
    for (const target of targets) {
      const delta = target - anchor
      const distance = Math.abs(delta)
      if (distance <= bestDistance) {
        bestDistance = distance
        best = position + delta
      }
    }
  }
  return best
}

function finite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback
}
