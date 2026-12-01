import { describe, expect, it } from 'vitest'

import { createRulerTicks, formatRulerValue } from '../../../src/react/workspace/ruler-ticks.js'

describe('ruler ticks', () => {
  it('creates major and minor ticks across the visible range', () => {
    const ticks = createRulerTicks({ zoom: 1, pan: { x: 0, y: 0 } }, 360)

    expect(ticks.some((tick) => tick.major && tick.value === 0)).toBe(true)
    expect(ticks.some((tick) => !tick.major)).toBe(true)
    expect(ticks.some((tick) => tick.major && tick.value === 100)).toBe(true)
    expect(ticks.length).toBeGreaterThan(10)
  })

  it('moves the ruler origin with pan and changes spacing with zoom', () => {
    const base = createRulerTicks({ zoom: 1, pan: { x: 0, y: 0 } }, 360)
    const zoomed = createRulerTicks({ zoom: 4, pan: { x: 40, y: 0 } }, 360)

    expect(base.find((tick) => tick.major && tick.value === 0)?.position).toBe(0)
    expect(zoomed.find((tick) => tick.major && tick.value === 0)?.position).toBe(40)
    expect(zoomed.filter((tick) => tick.major).length).toBeGreaterThan(
      base.filter((tick) => tick.major).length,
    )
  })

  it('formats integral and fractional document coordinates', () => {
    expect(formatRulerValue(0)).toBe('0')
    expect(formatRulerValue(100)).toBe('100')
    expect(formatRulerValue(12.5)).toBe('12.5')
  })
})
