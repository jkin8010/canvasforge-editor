/**
 * 从选区蒙版提取轮廓，用于把不规则选区变成矢量形状。
 *
 * ## 为什么需要
 *
 * 选区在编辑器里最终落成一张**栅格蒙版**，套索的路径点在选区内就丢了。
 * 填充时如果只按包围盒生成矩形，用户画的是圆的、填出来是方的；
 * 用蒙版裁剪虽然视觉正确，但图层从此被"遮罩"住，边界不可拖、不能改圆角。
 *
 * 这里把蒙版还原成多边形点集，让它重新成为几何。
 *
 * 算法是 Moore 邻域边界跟踪（只取外轮廓），再做 Douglas-Peucker 简化：
 * 选区轮廓不需要像素级精度，几十个点就足以描述，也便于后续节点编辑。
 */

export interface ContourPoint {
  readonly x: number
  readonly y: number
}

/** 边界跟踪最多走过的像素数，防止异常输入下死循环。 */
const MAX_STEPS = 4_000_000

/**
 * 追踪蒙版中最大的那个连通轮廓。
 *
 * 只返回一个轮廓：填充是"对选区上色"，多个分离区域会得到多个形状，
 * 那是另一个功能（分块填充），这里先把主轮廓做对。
 */
export function traceMaskContour(
  alpha: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  threshold = 128,
  epsilon = 1.5,
): ContourPoint[] {
  if (width <= 0 || height <= 0) return []

  const solid = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < width && y < height && (alpha[y * width + x] ?? 0) >= threshold

  // 找到第一个不透明像素作为起点（行优先，必然落在某个轮廓的边界上）。
  let startX = -1
  let startY = -1
  for (let y = 0; y < height && startY < 0; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (solid(x, y)) {
        startX = x
        startY = y
        break
      }
    }
  }
  if (startX < 0) return []

  // Moore 邻域：从起点向左探查，顺时针绕行。
  const neighbours = [
    [-1, 0], [-1, -1], [0, -1], [1, -1],
    [1, 0], [1, 1], [0, 1], [-1, 1],
  ] as const

  const points: ContourPoint[] = []
  let currentX = startX
  let currentY = startY
  let direction = 0
  const startKey = `${startX},${startY}`
  let steps = 0

  do {
    points.push({ x: currentX, y: currentY })
    let moved = false
    // 从"来向的下一个"开始绕一圈，找到下一个边界像素。
    for (let offset = 0; offset < 8; offset += 1) {
      const index = (direction + offset) % 8
      const [dx, dy] = neighbours[index]!
      const nextX = currentX + dx
      const nextY = currentY + dy
      if (!solid(nextX, nextY)) continue
      currentX = nextX
      currentY = nextY
      // 回退一格作为下次的起始方向，保证沿边界连续行走。
      direction = (index + 6) % 8
      moved = true
      break
    }
    if (!moved) break
    steps += 1
  } while (steps < MAX_STEPS && `${currentX},${currentY}` !== startKey)

  return simplifyClosedPolygon(points, epsilon)
}

/** Douglas-Peucker 简化（闭合多边形）。 */
export function simplifyClosedPolygon(points: readonly ContourPoint[], epsilon: number): ContourPoint[] {
  if (points.length <= 3) return [...points]
  const open = [...points, points[0]!]
  const simplified = simplifyPolyline(open, epsilon)
  // 去掉与首点重复的收尾点。
  if (simplified.length > 1) {
    const first = simplified[0]!
    const last = simplified[simplified.length - 1]!
    if (first.x === last.x && first.y === last.y) simplified.pop()
  }
  return simplified
}

function simplifyPolyline(points: readonly ContourPoint[], epsilon: number): ContourPoint[] {
  if (points.length < 3) return [...points]
  const first = points[0]!
  const last = points[points.length - 1]!
  let maxDistance = 0
  let index = 0
  for (let i = 1; i < points.length - 1; i += 1) {
    const distance = perpendicularDistance(points[i]!, first, last)
    if (distance > maxDistance) {
      maxDistance = distance
      index = i
    }
  }
  if (maxDistance <= epsilon) return [first, last]
  const left = simplifyPolyline(points.slice(0, index + 1), epsilon)
  const right = simplifyPolyline(points.slice(index), epsilon)
  return [...left.slice(0, -1), ...right]
}

function perpendicularDistance(point: ContourPoint, start: ContourPoint, end: ContourPoint): number {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared === 0) return Math.hypot(point.x - start.x, point.y - start.y)
  const t = ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared
  const clamped = Math.max(0, Math.min(1, t))
  return Math.hypot(point.x - (start.x + clamped * dx), point.y - (start.y + clamped * dy))
}

/** 把点集转成 SVG path 的 `d`（闭合多边形）。 */
export function contourToPathData(points: readonly ContourPoint[], scale = 1, offsetX = 0, offsetY = 0): string {
  if (points.length < 3) return ''
  const parts = points.map((point, index) => {
    const x = point.x * scale - offsetX
    const y = point.y * scale - offsetY
    return `${index === 0 ? 'M' : 'L'}${round(x)} ${round(y)}`
  })
  return `${parts.join(' ')} Z`
}

function round(value: number): string {
  return String(Math.round(value * 100) / 100)
}
