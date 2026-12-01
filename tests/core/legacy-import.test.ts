import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { importLegacyDocument } from '../../src/core/index.js'

const fixture = JSON.parse(readFileSync(
  new URL('../fixtures/legacy-basic.json', import.meta.url),
  'utf8',
)) as unknown

describe('importLegacyDocument', () => {
  it('imports supported flat Fabric objects deterministically', () => {
    const result = importLegacyDocument(fixture, {
      documentId: 'legacy-basic',
      name: 'Legacy Basic',
      now: '2026-07-14T08:00:00.000Z',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return

    const { document, warnings } = result
    expect(warnings).toEqual([])
    expect(document.rootLayerIds).toEqual([
      'hero-image',
      'heading',
      'caption',
      'card',
      'circle',
      'ellipse',
      'polygon',
      'path',
    ])
    expect(document.canvas).toEqual({
      width: 1200,
      height: 800,
      background: { kind: 'solid', color: '#f7f7f7' },
    })

    expect(document.layers['hero-image']).toMatchObject({
      id: 'hero-image',
      type: 'image',
      name: 'Hero',
      opacity: 0.8,
      locked: true,
      size: { width: 640, height: 480 },
      assetId: 'asset:hero-image',
      transform: {
        x: 600,
        y: 400,
        scaleX: 0.5,
        scaleY: 0.5,
        rotation: 15,
        pivot: { x: 0.5, y: 0.5 },
      },
    })
    expect(document.assets['asset:hero-image']).toEqual({
      id: 'asset:hero-image',
      kind: 'image',
      mimeType: 'image/png',
      source: { kind: 'external', url: 'https://assets.example.com/hero.png' },
      width: 640,
      height: 480,
    })

    expect(document.layers.heading).toMatchObject({
      type: 'text',
      name: 'Heading',
      text: 'Hello Studio',
      fontFamily: 'Inter',
      fontSize: 48,
      fill: { kind: 'solid', color: '#111111' },
      align: 'center',
    })
    expect(document.layers.caption).toMatchObject({
      type: 'text',
      text: 'A reusable editor',
      align: 'right',
      transform: { pivot: { x: 1, y: 1 } },
    })

    expect(document.layers.card).toMatchObject({
      type: 'shape',
      shape: 'rectangle',
      name: 'Card',
      visible: false,
      fill: { kind: 'solid', color: '#ffffff' },
      stroke: { kind: 'solid', color: '#dddddd' },
      strokeWidth: 2,
    })
    expect(document.layers.circle).toMatchObject({ type: 'shape', shape: 'ellipse' })
    expect(document.layers.ellipse).toMatchObject({ type: 'shape', shape: 'ellipse' })
    expect(document.layers.polygon).toMatchObject({
      type: 'shape',
      shape: 'polygon',
      points: [{ x: 0, y: 80 }, { x: 60, y: 0 }, { x: 120, y: 80 }],
    })
    expect(document.layers.path).toMatchObject({
      type: 'shape',
      shape: 'path',
      pathData: 'M 0 0 L 100 0 L 50 100 z',
      transform: { skewX: 5, flipY: true },
    })
  })

  it('imports data image sources and generates stable fallback IDs', () => {
    const result = importLegacyDocument({
      width: 10,
      height: 10,
      main: {
        objects: [{
          type: 'image',
          src: 'data:image/webp;base64,AAAA',
          width: 10,
          height: 10,
        }],
      },
    }, {
      documentId: 'data-image',
      name: 'Data Image',
      now: '2026-07-14T08:00:00.000Z',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.document.rootLayerIds).toEqual(['legacy-layer-0-0'])
    expect(result.document.assets['asset:legacy-layer-0-0']).toMatchObject({
      mimeType: 'image/webp',
      source: { kind: 'data', data: 'data:image/webp;base64,AAAA' },
    })
  })

  it('returns parser errors without creating a partial document', () => {
    expect(importLegacyDocument({ width: 10 }, {
      documentId: 'invalid',
      name: 'Invalid',
    })).toEqual({
      ok: false,
      errors: [{ path: '$.height', message: 'Expected a finite positive number' }],
    })
  })
})
