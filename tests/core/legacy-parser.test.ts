import { describe, expect, it } from 'vitest'
import { parseLegacyCanvas } from '../../src/core/index.js'

const validCanvas = {
  width: 1280,
  height: 720,
  main: {
    objects: [{
      id: 'image-1',
      type: 'Image',
      src: 'https://example.com/image.png',
      customProperty: { preserved: true },
    }],
  },
  background: null,
  backgroundColor: '#ffffff',
}

describe('parseLegacyCanvas', () => {
  it('parses an object and preserves raw object properties', () => {
    const result = parseLegacyCanvas(validCanvas)

    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.value).toMatchObject({
      width: 1280,
      height: 720,
      background: null,
      backgroundColor: '#ffffff',
    })
    expect(result.value.main.objects[0]).toEqual({
      type: 'Image',
      normalizedType: 'image',
      raw: validCanvas.main.objects[0],
    })
  })

  it('parses a JSON string', () => {
    const result = parseLegacyCanvas(JSON.stringify(validCanvas))

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.width).toBe(1280)
  })

  it('does not confuse a legacy ok property with the parse result', () => {
    const result = parseLegacyCanvas({
      ...validCanvas,
      ok: 'legacy-metadata',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.raw.ok).toBe('legacy-metadata')
  })

  it('reports invalid JSON', () => {
    expect(parseLegacyCanvas('{invalid')).toEqual({
      ok: false,
      errors: [{ path: '$', message: 'Invalid JSON' }],
    })
  })

  it('requires main.objects', () => {
    expect(parseLegacyCanvas({ width: 100, height: 100, main: {} }))
      .toEqual({
        ok: false,
        errors: [{ path: '$.main.objects', message: 'Expected an array' }],
      })
  })

  it.each([
    { width: 0, height: 100, path: '$.width' },
    { width: 100, height: -1, path: '$.height' },
    { width: Number.NaN, height: 100, path: '$.width' },
  ])('rejects invalid dimensions at $path', ({ width, height, path }) => {
    const result = parseLegacyCanvas({
      width,
      height,
      main: { objects: [] },
    })

    expect(result).toEqual({
      ok: false,
      errors: [{ path, message: 'Expected a finite positive number' }],
    })
  })

  it('rejects non-object input and object entries', () => {
    expect(parseLegacyCanvas([])).toEqual({
      ok: false,
      errors: [{ path: '$', message: 'Expected a plain object' }],
    })
    expect(parseLegacyCanvas({
      width: 100,
      height: 100,
      main: { objects: [null] },
    })).toEqual({
      ok: false,
      errors: [{ path: '$.main.objects[0]', message: 'Expected a plain object' }],
    })
  })
})
