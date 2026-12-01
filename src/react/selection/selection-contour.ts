import type { SelectionRaster } from '../../core/selection/index.js'

/**
 * 覆盖度栅格 → 边界轮廓（栅格像素坐标的闭合多边形，供 SVG 虚线绘制）。
 *
 * FIX9：布尔运算（添加/减去/相交）后的选区**不再是矩形/椭圆**，必须按**真实覆盖度轮廓**
 * 画虚线框；只画包围盒会导致"看起来没有变化"（用户实测反馈）。
 *
 * 算法：二值化（coverage ≥ threshold）后沿像素边界做**裂缝跟踪**（crack following）：
 * 逐像素收集"内部像素与外部相邻"的边界线段，再按端点串成闭合环。
 * 复杂度 O(内部像素)，输出点位于像素格点上（整数坐标）。
 */
export function traceCoverageContours(
  raster: SelectionRaster,
  threshold = 128,
): Array<Array<readonly [number, number]>> {
  const { width, height, coverage } = raster
  const inside = (x: number, y: number): boolean => (
    x >= 0 && y >= 0 && x < width && y < height && coverage[y * width + x]! >= threshold
  )
  // 端点 → 相邻端点（无向边，顶点用 "x,y" 字符串键）。
  const adjacency = new Map<string, string[]>()
  const key = (x: number, y: number): string => `${x},${y}`
  const addEdge = (ax: number, ay: number, bx: number, by: number): void => {
    const a = key(ax, ay)
    const b = key(bx, by)
    const listA = adjacency.get(a) ?? []
    listA.push(b)
    adjacency.set(a, listA)
    const listB = adjacency.get(b) ?? []
    listB.push(a)
    adjacency.set(b, listB)
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!inside(x, y)) continue
      if (!inside(x, y - 1)) addEdge(x, y, x + 1, y)
      if (!inside(x, y + 1)) addEdge(x, y + 1, x + 1, y + 1)
      if (!inside(x - 1, y)) addEdge(x, y, x, y + 1)
      if (!inside(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1)
    }
  }
  // 串环：每条边只使用一次。
  const used = new Set<string>()
  const edgeKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`)
  const loops: Array<Array<readonly [number, number]>> = []
  for (const [start, neighbours] of adjacency) {
    for (const first of neighbours) {
      const firstKey = edgeKey(start, first)
      if (used.has(firstKey)) continue
      const loop: string[] = [start]
      let previous = start
      let current = first
      used.add(firstKey)
      let guard = 0
      while (current !== start && guard < 4 * (width * height + 4)) {
        guard += 1
        loop.push(current)
        const nextList = adjacency.get(current) ?? []
        let next: string | undefined
        for (const candidate of nextList) {
          if (candidate === previous) continue
          if (used.has(edgeKey(current, candidate))) continue
          next = candidate
          break
        }
        if (!next) break
        used.add(edgeKey(current, next))
        previous = current
        current = next
      }
      if (current !== start) continue // 未闭合（异常网格），跳过
      loops.push(loop.map((point) => {
        const [px, py] = point.split(',').map(Number) as [number, number]
        return [px, py] as const
      }))
    }
  }
  return loops
}
