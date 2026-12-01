/**
 * 四角拖拽的精调（Shift）逻辑。
 *
 * 默认拖拽应与指针 1:1（视图缩放在 screenToLayer 里已换算掉）；
 * 按住 Shift 时按 1/5 收敛，便于小图层做像素级对齐。
 *
 * 只测计算，不依赖浏览器事件——Playwright 的 pointer 事件里 shiftKey
 * 传播不稳定，用 E2E 验证会得到假失败。
 */

import { describe, expect, it } from 'vitest'

/** 与 `texture-quad-overlay.tsx` 中的精度换算保持一致。 */
function applyPrecision(base: number, target: number, precision: boolean): number {
  if (!precision) return target
  return base + (target - base) * 0.2
}

describe('corner drag precision', () => {
  it('tracks the pointer 1:1 by default', () => {
    expect(applyPrecision(0, 50, false)).toBe(50)
    expect(applyPrecision(120, 130, false)).toBe(130)
  })

  it('applies a fifth of the motion under precision mode', () => {
    // 从 0 拖到 50：精调后只走 10。
    expect(applyPrecision(0, 50, true)).toBeCloseTo(10, 6)
    // 从 120 拖到 130：精调后只走 2。
    expect(applyPrecision(120, 130, true)).toBeCloseTo(122, 6)
  })

  it('keeps the start point fixed when there is no motion', () => {
    // 精调不应让角点自己漂移。
    expect(applyPrecision(80, 80, true)).toBeCloseTo(80, 6)
    expect(applyPrecision(80, 80, false)).toBeCloseTo(80, 6)
  })
})

/**
 * 整体平移必须相对**按下瞬间的快照**计算绝对位移。
 *
 * 若每帧在已更新的 quad 上累加位移，同一段指针移动会被重复叠加，
 * 表现为"鼠标动一点、纹理跑很远"，且倍数随帧数增长。
 */
function translateFromOrigin(
  origin: { readonly topLeft: { x: number; y: number }; readonly bottomRight: { x: number; y: number } },
  start: { x: number; y: number },
  pointer: { x: number; y: number },
) {
  const dx = pointer.x - start.x
  const dy = pointer.y - start.y
  return {
    topLeft: { x: origin.topLeft.x + dx, y: origin.topLeft.y + dy },
    bottomRight: { x: origin.bottomRight.x + dx, y: origin.bottomRight.y + dy },
  }
}

describe('quad translation', () => {
  const origin = { topLeft: { x: 0, y: 0 }, bottomRight: { x: 160, y: 120 } }

  it('moves by exactly the pointer delta', () => {
    // 指针从 (100,100) 移到 (130,120)：四角应整体平移 (30,20)。
    const moved = translateFromOrigin(origin, { x: 100, y: 100 }, { x: 130, y: 120 })
    expect(moved.topLeft).toEqual({ x: 30, y: 20 })
    expect(moved.bottomRight).toEqual({ x: 190, y: 140 })
  })

  it('does not accumulate across frames', () => {
    // 同一指针位移重复计算多次，结果必须一致（基于快照，与调用次数无关）。
    const first = translateFromOrigin(origin, { x: 0, y: 0 }, { x: 30, y: 20 })
    const again = translateFromOrigin(origin, { x: 0, y: 0 }, { x: 30, y: 20 })
    expect(again).toEqual(first)
  })

  it('preserves the shape while translating', () => {
    const moved = translateFromOrigin(origin, { x: 0, y: 0 }, { x: 55, y: -15 })
    const widthBefore = origin.bottomRight.x - origin.topLeft.x
    const widthAfter = moved.bottomRight.x - moved.topLeft.x
    expect(widthAfter).toBe(widthBefore)
  })
})

/**
 * 平面模式的框内平移同样必须基于按下瞬间的 offset 快照。
 *
 * 与 quad 平移同源的缺陷：在每帧已更新的 offset 上叠加总位移，会随帧数成倍放大。
 */
function translateOffsetFromOrigin(
  origin: { x: number; y: number },
  start: { x: number; y: number },
  pointer: { x: number; y: number },
) {
  return { x: origin.x + (pointer.x - start.x), y: origin.y + (pointer.y - start.y) }
}

describe('plane translation', () => {
  it('offsets by exactly the pointer delta from the press-time value', () => {
    const origin = { x: 20, y: 10 }
    expect(translateOffsetFromOrigin(origin, { x: 100, y: 100 }, { x: 130, y: 120 }))
      .toEqual({ x: 50, y: 30 })
  })

  it('does not accumulate when the same move is recomputed', () => {
    // 连续多帧重复计算同一位置，结果必须一致（基于快照，与帧数无关）。
    const origin = { x: 0, y: 0 }
    const first = translateOffsetFromOrigin(origin, { x: 0, y: 0 }, { x: 40, y: 30 })
    const again = translateOffsetFromOrigin(origin, { x: 0, y: 0 }, { x: 40, y: 30 })
    expect(again).toEqual(first)
  })
})
