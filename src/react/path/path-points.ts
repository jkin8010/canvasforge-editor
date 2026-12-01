/**
 * 路径点读写。
 *
 * 钢笔与套索生成的路径统一是**绝对坐标的折线**（`M x y L x y ... Z`），
 * 所以这里不需要完整的 SVG 解析器：只认识自己写出去的那一种格式，
 * 遇到不认识的命令直接返回空数组，让调用方放弃编辑而不是猜。
 */

export interface PathPoint {
  readonly x: number
  readonly y: number
}

/** 从 `pathData` 中取出折线点集；无法识别时返回空数组。 */
export function parsePathPoints(pathData: string | undefined): PathPoint[] {
  if (!pathData) return []
  // 命令字母与数字必须分开切，"M0 0" 里的 M 和 0 是两个 token。
  const tokens = pathData.match(/[MLZmlz]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []
  const points: PathPoint[] = []
  let index = 0
  while (index < tokens.length) {
    const token = tokens[index]
    if (token === 'M' || token === 'L') {
      const x = Number(tokens[index + 1])
      const y = Number(tokens[index + 2])
      if (!Number.isFinite(x) || !Number.isFinite(y)) return []
      points.push({ x, y })
      index += 3
      continue
    }
    if (token === 'Z' || token === 'z') {
      index += 1
      continue
    }
    // 不认识贝塞尔等命令：不假装能编辑它。
    return []
  }
  return points
}

/** 用点集重建闭合折线的 `pathData`。 */
export function buildPathData(points: readonly PathPoint[]): string {
  if (points.length < 3) return ''
  const parts = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${round(point.x)} ${round(point.y)}`)
  return `${parts.join(' ')} Z`
}

/** 点集的包围盒，用于同步图层的 size 与 transform。 */
export function pointsBounds(points: readonly PathPoint[]): { x: number; y: number; width: number; height: number } {
  if (points.length === 0) return { x: 0, y: 0, width: 1, height: 1 }
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  return {
    x: minX,
    y: minY,
    width: Math.max(1, Math.max(...xs) - minX),
    height: Math.max(1, Math.max(...ys) - minY),
  }
}

/** 把点集平移到图层局部坐标（减去左上角）。 */
export function toLocalPoints(points: readonly PathPoint[], origin: PathPoint): PathPoint[] {
  return points.map((point) => ({ x: point.x - origin.x, y: point.y - origin.y }))
}

function round(value: number): string {
  return String(Math.round(value * 100) / 100)
}
