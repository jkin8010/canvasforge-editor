export interface AlignmentBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface AlignmentGuide {
  axis: 'vertical' | 'horizontal'
  position: number
  start: number
  end: number
}

const GUIDE_PADDING = 24

export function unionAlignmentBounds(bounds: readonly AlignmentBounds[]): AlignmentBounds | undefined {
  if (bounds.length === 0) return undefined
  const left = Math.min(...bounds.map((item) => item.x))
  const top = Math.min(...bounds.map((item) => item.y))
  const right = Math.max(...bounds.map((item) => item.x + item.width))
  const bottom = Math.max(...bounds.map((item) => item.y + item.height))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

export function calculateAlignmentGuides(
  moving: AlignmentBounds,
  references: readonly AlignmentBounds[],
  threshold = 8,
): AlignmentGuide[] {
  if (references.length === 0) return []
  const movingX = [moving.x, moving.x + moving.width / 2, moving.x + moving.width]
  const movingY = [moving.y, moving.y + moving.height / 2, moving.y + moving.height]
  const guides: AlignmentGuide[] = []

  const vertical = nearestGuide(
    movingX,
    references.flatMap((item) => [item.x, item.x + item.width / 2, item.x + item.width]),
    threshold,
  )
  if (vertical) {
    guides.push({
      axis: 'vertical',
      position: vertical.position,
      start: Math.min(moving.y, ...references.map((item) => item.y)) - GUIDE_PADDING,
      end: Math.max(
        moving.y + moving.height,
        ...references.map((item) => item.y + item.height),
      ) + GUIDE_PADDING,
    })
  }

  const horizontal = nearestGuide(
    movingY,
    references.flatMap((item) => [item.y, item.y + item.height / 2, item.y + item.height]),
    threshold,
  )
  if (horizontal) {
    guides.push({
      axis: 'horizontal',
      position: horizontal.position,
      start: Math.min(moving.x, ...references.map((item) => item.x)) - GUIDE_PADDING,
      end: Math.max(
        moving.x + moving.width,
        ...references.map((item) => item.x + item.width),
      ) + GUIDE_PADDING,
    })
  }
  return guides
}

function nearestGuide(
  movingPositions: readonly number[],
  referencePositions: readonly number[],
  threshold: number,
): { position: number; distance: number } | undefined {
  let best: { position: number; distance: number } | undefined
  for (const moving of movingPositions) {
    for (const reference of referencePositions) {
      const distance = Math.abs(moving - reference)
      if (distance > threshold || (best && distance >= best.distance)) continue
      best = { position: reference, distance }
    }
  }
  return best
}
