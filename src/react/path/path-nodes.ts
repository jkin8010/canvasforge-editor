/**
 * 路径节点模型：支持直线段与三次贝塞尔段。
 *
 * ## 为什么不再是"一堆点"
 *
 * 折线点集无法表达曲线：钢笔要能从落点拖出控制柄，节点编辑器要能单独调
 * 进/出两个控制点。所以节点升级成 `{ point, in?, out? }`，控制点是**绝对坐标**，
 * 与点本身同一坐标系——相对坐标在拖动时要反复换算，容易出错。
 *
 * 序列化仍是绝对坐标的 SVG path：直线段输出 `L`，有控制点的段输出 `C`。
 */

export interface PathPoint {
  readonly x: number
  readonly y: number
}

export interface PathNode {
  readonly point: PathPoint
  /** 进入该点的控制点（上一段的第三个控制点）。 */
  readonly in?: PathPoint
  /** 离开该点的控制点（下一段的第一个控制点）。 */
  readonly out?: PathPoint
}

/** 从 `pathData` 解析节点；只认识 M/L/C/Z，其余命令一律放弃编辑。 */
export function parsePathNodes(pathData: string | undefined): PathNode[] {
  if (!pathData) return []
  // 命令字母与数字必须分开切，"M0 0" 里的 M 和 0 是两个 token。
  const tokens = pathData.match(/[MLCZmlcz]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []
  const nodes: PathNode[] = []
  let index = 0

  const number = (): number | null => {
    const value = Number(tokens[index])
    return Number.isFinite(value) ? value : null
  }

  while (index < tokens.length) {
    const token = tokens[index] ?? ''
    // 相对命令（小写）坐标基准不同，按绝对坐标解析会画错位置，直接放弃。
    if (token !== token.toUpperCase()) return []
    const command = token.toUpperCase()
    if (command === 'Z') {
      index += 1
      continue
    }
    if (command === 'M' || command === 'L') {
      index += 1
      const x = number(); index += 1
      const y = number(); index += 1
      if (x === null || y === null) return []
      nodes.push({ point: { x, y } })
      continue
    }
    if (command === 'C') {
      index += 1
      const c1x = number(); index += 1
      const c1y = number(); index += 1
      const c2x = number(); index += 1
      const c2y = number(); index += 1
      const x = number(); index += 1
      const y = number(); index += 1
      if (c1x === null || c1y === null || c2x === null || c2y === null || x === null || y === null) return []
      const previous = nodes[nodes.length - 1]
      if (!previous) return []
      // C 段落在前一个节点的 out 与当前节点的 in 上。
      nodes[nodes.length - 1] = { ...previous, out: { x: c1x, y: c1y } }
      nodes.push({ point: { x, y }, in: { x: c2x, y: c2y } })
      continue
    }
    // 相对命令、Q/S/A 等未支持：放弃，而不是猜。
    return []
  }
  return nodes
}

/** 激活一个尚无控制柄的节点时，按相邻节点方向给出可视化的默认摇臂。 */
export function defaultNodeHandles(nodes: readonly PathNode[], index: number): { in: PathPoint; out: PathPoint } {
  const node = nodes[index]
  if (!node) return { in: { x: 0, y: 0 }, out: { x: 0, y: 0 } }
  const previous = nodes[index - 1] ?? nodes[index + 1]
  const next = nodes[index + 1] ?? nodes[index - 1]
  let dx = 0
  let dy = 0
  if (previous && next) {
    dx = next.point.x - previous.point.x
    dy = next.point.y - previous.point.y
  } else if (next) {
    dx = next.point.x - node.point.x
    dy = next.point.y - node.point.y
  } else if (previous) {
    dx = node.point.x - previous.point.x
    dy = node.point.y - previous.point.y
  }
  const length = Math.hypot(dx, dy)
  if (length < 0.001) return { in: { x: node.point.x, y: node.point.y - 24 }, out: { x: node.point.x, y: node.point.y + 24 } }
  const ux = dx / length
  const uy = dy / length
  const reach = Math.min(48, Math.max(16, length * 0.35))
  return {
    in: { x: node.point.x - ux * reach, y: node.point.y - uy * reach },
    out: { x: node.point.x + ux * reach, y: node.point.y + uy * reach },
  }
}

/** 用节点重建 `pathData`；直线段输出 L，带控制点的段输出 C。 */
export function buildPathDataFromNodes(nodes: readonly PathNode[]): string {
  if (nodes.length < 3) return ''
  const parts: string[] = [`M${round(nodes[0]!.point.x)} ${round(nodes[0]!.point.y)}`]
  for (let index = 1; index <= nodes.length; index += 1) {
    const from = nodes[index - 1]!
    const to = nodes[index % nodes.length]!
    const closing = index === nodes.length
    const hasCurve = Boolean(from.out || to.in)
    if (hasCurve) {
      const c1 = from.out ?? from.point
      const c2 = to.in ?? to.point
      parts.push(`C${round(c1.x)} ${round(c1.y)} ${round(c2.x)} ${round(c2.y)} ${round(to.point.x)} ${round(to.point.y)}`)
    } else if (!closing) {
      parts.push(`L${round(to.point.x)} ${round(to.point.y)}`)
    }
  }
  return `${parts.join(' ')} Z`
}

/** 节点的包围盒（含控制点，保证曲线不被裁掉）。 */
export function nodesBounds(nodes: readonly PathNode[]): { x: number; y: number; width: number; height: number } {
  const points: PathPoint[] = []
  for (const node of nodes) {
    points.push(node.point)
    if (node.in) points.push(node.in)
    if (node.out) points.push(node.out)
  }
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

/**
 * 在第 `segmentIndex` 段的**中点**插入一个节点。
 *
 * 曲线段用 de Casteljau 求 t=0.5 的位置，插进去的节点落在原曲线上，
 * 形状不会因为"加点"而跳变；直线段取两端中点。
 */
export function insertNodeAt(nodes: readonly PathNode[], segmentIndex: number): PathNode[] {
  if (nodes.length < 2) return [...nodes]
  const from = nodes[segmentIndex]
  const to = nodes[(segmentIndex + 1) % nodes.length]
  if (!from || !to) return [...nodes]

  const midpoint = segmentMidpoint(from, to)
  const inserted: PathNode = { point: midpoint }
  const next = [...nodes]
  next.splice(segmentIndex + 1, 0, inserted)
  return next
}

/** 删除第 `index` 个节点；少于 3 个节点时拒绝（否则不再是闭合形状）。 */
export function removeNodeAt(nodes: readonly PathNode[], index: number): PathNode[] | null {
  if (nodes.length <= 3) return null
  if (index < 0 || index >= nodes.length) return null
  return nodes.filter((_, i) => i !== index)
}

function segmentMidpoint(from: PathNode, to: PathNode): PathPoint {
  const p0 = from.point
  const p3 = to.point
  if (!from.out && !to.in) {
    return { x: (p0.x + p3.x) / 2, y: (p0.y + p3.y) / 2 }
  }
  const p1 = from.out ?? p0
  const p2 = to.in ?? p3
  // de Casteljau：t = 0.5 时各层中点连成曲线上的点。
  const a = midpointOf(p0, p1)
  const b = midpointOf(p1, p2)
  const c = midpointOf(p2, p3)
  const d = midpointOf(a, b)
  const e = midpointOf(b, c)
  return midpointOf(d, e)
}

function midpointOf(a: PathPoint, b: PathPoint): PathPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function round(value: number): string {
  return String(Math.round(value * 100) / 100)
}
