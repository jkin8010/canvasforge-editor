import { describe, expect, it } from 'vitest'

import { createGradientFillDataUrl, gradientPreviewCss, linearGradientLine, normalizeGradientStops, radialGradientGeometry, validateFillGradientStops } from '../../src/react/fill/gradient-fill.js'

const STOPS = [{ offset: 0, color: '#ff0000' }, { offset: 1, color: '#0000ff' }]

describe('gradient stops', () => {
  it('normalizes colours and sorts 2–4 stops', () => {
    expect(normalizeGradientStops([{ offset: 1, color: 'blue' }, { offset: 0, color: 'red' }])).toEqual([
      { offset: 0, color: '#ff0000' },
      { offset: 1, color: '#0000ff' },
    ])
    expect(normalizeGradientStops([{ offset: 0, color: '#000' }, { offset: 0.5, color: '#0f0' }, { offset: 1, color: '#00f' }])).toHaveLength(3)
    expect(normalizeGradientStops([{ offset: 0, color: 'red' }])).toBeNull()
    expect(normalizeGradientStops([{ offset: 0, color: 'red' }, { offset: 1.1, color: 'blue' }])).toBeNull()
    expect(normalizeGradientStops([{ offset: 0, color: 'not-colour' }, { offset: 1, color: 'blue' }])).toBeNull()
    expect(normalizeGradientStops([{ offset: 0, color: 'red' }, { offset: 1, color: 'blue' }, { offset: 0.5, color: 'green' }, { offset: 0.7, color: '#fff' }, { offset: 0.9, color: '#000' }])).toBeNull()
  })
})

describe('gradient geometry', () => {
  it('maps CSS angles to linear endpoints', () => {
    expect(linearGradientLine(100, 100, 0)).toEqual({ x0: 50, y0: 100, x1: 50, y1: 0 })
    expect(linearGradientLine(100, 100, 90)).toEqual({ x0: 0, y0: 50, x1: 100, y1: 50 })
    const diagonal = linearGradientLine(200, 100, 45)
    expect(diagonal.x0).toBeGreaterThanOrEqual(0)
    expect(diagonal.x1).toBeLessThanOrEqual(200)
    expect(diagonal.x0).toBeLessThan(diagonal.x1)
    expect(diagonal.y0).toBeGreaterThan(diagonal.y1)
  })

  it('maps normalized radial center/radius and rejects invalid values', () => {
    expect(radialGradientGeometry(200, 100, { x: 0.5, y: 0.5 }, 0.5)).toEqual({ cx: 100, cy: 50, r: 100 })
    expect(radialGradientGeometry(200, 100, { x: 2, y: 0.5 })).toBeNull()
    expect(radialGradientGeometry(200, 100, { x: 0.5, y: 0.5 }, 0)).toBeNull()
  })

  it('strictly validates 2–4 UI stops (count/offset/duplicate/colour)', () => {
    expect(validateFillGradientStops([{ offset: 0, color: 'red' }, { offset: 1, color: 'blue' }])).toMatchObject({ ok: true })
    expect(validateFillGradientStops([{ offset: 0, color: 'red' }])).toEqual({ ok: false, reason: 'count' })
    expect(validateFillGradientStops([{ offset: 0, color: 'red' }, { offset: 0.5, color: 'green' }, { offset: 0.6, color: 'blue' }, { offset: 0.7, color: 'white' }, { offset: 1, color: 'black' }])).toEqual({ ok: false, reason: 'count' })
    expect(validateFillGradientStops([{ offset: -0.1, color: 'red' }, { offset: 1, color: 'blue' }])).toEqual({ ok: false, reason: 'offset' })
    expect(validateFillGradientStops([{ offset: 0.5, color: 'red' }, { offset: 0.5, color: 'blue' }])).toEqual({ ok: false, reason: 'duplicate' })
    expect(validateFillGradientStops([{ offset: 0, color: 'nope' }, { offset: 1, color: 'blue' }])).toEqual({ ok: false, reason: 'color' })
    expect(validateFillGradientStops([{ offset: 1, color: 'blue' }, { offset: 0, color: 'red' }])).toMatchObject({ ok: true, stops: [{ offset: 0 }, { offset: 1 }] })
  })

  it('builds deterministic CSS previews and rejects DOM-less PNG generation', () => {
    expect(gradientPreviewCss({ kind: 'linear', stops: STOPS, angle: 45 })).toBe('linear-gradient(45deg, #ff0000 0%, #0000ff 100%)')
    expect(gradientPreviewCss({ kind: 'radial', stops: STOPS })).toContain('radial-gradient(circle at 50% 50%')
    expect(createGradientFillDataUrl({ kind: 'linear', width: 10, height: 10, stops: STOPS })).toBeNull()
  })
})

describe('point gradient geometry', () => {
  it('passes linear endpoints through and derives radial radius', async () => {
    const { gradientFromPointsGeometry } = await import('../../src/react/fill/gradient-fill.js')
    expect(gradientFromPointsGeometry('linear', { x: 10, y: 20 }, { x: 200, y: 100 })).toMatchObject({ x0: 10, y0: 20, x1: 200, y1: 100 })
    expect(gradientFromPointsGeometry('radial', { x: 100, y: 50 }, { x: 400, y: 50 })).toMatchObject({ x0: 100, y0: 50, radius: 300 })
    expect(gradientFromPointsGeometry('radial', { x: 100, y: 50 }, { x: 100, y: 50 })).toMatchObject({ radius: 0.5 })
    expect(gradientFromPointsGeometry('linear', { x: 10, y: 20 }, { x: 10, y: 20 })).toBeNull()
    expect(gradientFromPointsGeometry('linear', { x: Number.NaN, y: 20 }, { x: 10, y: 20 })).toBeNull()
  })
})
