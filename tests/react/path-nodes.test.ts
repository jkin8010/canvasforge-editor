import { describe, expect, it } from 'vitest'

import { buildPathDataFromNodes, insertNodeAt, nodesBounds, parsePathNodes, removeNodeAt } from '../../src/react/path/path-nodes.js'

describe('parsePathNodes', () => {
  it('reads straight segments', () => {
    expect(parsePathNodes('M0 0 L10 0 L10 10 Z')).toEqual([
      { point: { x: 0, y: 0 } },
      { point: { x: 10, y: 0 } },
      { point: { x: 10, y: 10 } },
    ])
  })

  it('reads cubic segments into in/out controls', () => {
    const nodes = parsePathNodes('M0 0 C10 0 20 10 20 20 Z')
    expect(nodes).toHaveLength(2)
    expect(nodes[0]).toEqual({ point: { x: 0, y: 0 }, out: { x: 10, y: 0 } })
    expect(nodes[1]).toEqual({ point: { x: 20, y: 20 }, in: { x: 20, y: 10 } })
  })

  it('refuses arc and relative commands instead of guessing', () => {
    expect(parsePathNodes('M0 0 A5 5 0 0 1 10 10 Z')).toEqual([])
    expect(parsePathNodes('M0 0 l10 0 z')).toEqual([])
  })

  it('returns nothing for empty input', () => {
    expect(parsePathNodes(undefined)).toEqual([])
    expect(parsePathNodes('')).toEqual([])
  })
})

describe('buildPathDataFromNodes', () => {
  it('writes L for straight runs', () => {
    const data = buildPathDataFromNodes([
      { point: { x: 0, y: 0 } },
      { point: { x: 10, y: 0 } },
      { point: { x: 10, y: 10 } },
    ])
    expect(data).toBe('M0 0 L10 0 L10 10 Z')
  })

  it('writes C when a node carries a control point', () => {
    const data = buildPathDataFromNodes([
      { point: { x: 0, y: 0 }, out: { x: 10, y: 0 } },
      { point: { x: 20, y: 20 }, in: { x: 20, y: 10 } },
      { point: { x: 0, y: 20 } },
    ])
    expect(data).toContain('C10 0 20 10 20 20')
  })

  it('round-trips curves through the parser', () => {
    const nodes = [
      { point: { x: 0, y: 0 }, out: { x: 10, y: 0 } },
      { point: { x: 20, y: 20 }, in: { x: 20, y: 10 } },
      { point: { x: 0, y: 20 } },
    ]
    expect(parsePathNodes(buildPathDataFromNodes(nodes))).toEqual(nodes)
  })

  it('needs three nodes', () => {
    expect(buildPathDataFromNodes([{ point: { x: 0, y: 0 } }])).toBe('')
  })
})

describe('nodesBounds', () => {
  it('includes control points so curves are not clipped', () => {
    const bounds = nodesBounds([
      { point: { x: 0, y: 0 }, out: { x: 30, y: -10 } },
      { point: { x: 10, y: 10 } },
      { point: { x: 0, y: 10 } },
    ])
    expect(bounds.x).toBe(0)
    expect(bounds.y).toBe(-10)
    expect(bounds.width).toBe(30)
  })
})

describe('insertNodeAt', () => {
  it('adds a midpoint on a straight segment', () => {
    const nodes = [
      { point: { x: 0, y: 0 } },
      { point: { x: 10, y: 0 } },
      { point: { x: 10, y: 10 } },
    ]
    const next = insertNodeAt(nodes, 0)
    expect(next).toHaveLength(4)
    expect(next[1]).toEqual({ point: { x: 5, y: 0 } })
  })

  it('keeps a curve point on the curve', () => {
    const nodes = [
      { point: { x: 0, y: 0 }, out: { x: 10, y: 0 } },
      { point: { x: 20, y: 20 }, in: { x: 20, y: 10 } },
      { point: { x: 0, y: 20 } },
    ]
    const inserted = insertNodeAt(nodes, 0)[1]!
    // t=0.5 的点必在起点与终点的包围盒内，且不等于两端。
    expect(inserted.point.x).toBeGreaterThan(0)
    expect(inserted.point.x).toBeLessThan(20)
    expect(inserted.point.y).toBeGreaterThan(0)
    expect(inserted.point.y).toBeLessThan(20)
  })
})

describe('removeNodeAt', () => {
  it('drops a node when enough remain', () => {
    const nodes = [
      { point: { x: 0, y: 0 } },
      { point: { x: 10, y: 0 } },
      { point: { x: 10, y: 10 } },
      { point: { x: 0, y: 10 } },
    ]
    expect(removeNodeAt(nodes, 1)).toHaveLength(3)
  })

  it('refuses to go below a triangle', () => {
    const nodes = [
      { point: { x: 0, y: 0 } },
      { point: { x: 10, y: 0 } },
      { point: { x: 0, y: 10 } },
    ]
    expect(removeNodeAt(nodes, 0)).toBeNull()
  })
})
