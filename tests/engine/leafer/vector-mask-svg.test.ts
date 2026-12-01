import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../../src/core/index.js'
import {
  createVectorMaskDataUrl,
  escapeSvg,
  svgNumber,
} from '../../../src/engine/leafer/vector-mask-svg.js'

/**
 * FIX-WAND-VECTOR-MASK：矢量蒙版 SVG 投影纯函数 golden。
 *
 * 这些断言钉住**尺寸/transform/内容**，因为 Leafer 渲染与魔棒采样现在共用同一份投影；
 * 任何几何漂移都会同时改变画面与取样。
 */

type Layer = ReturnType<typeof createEmptyDocument>['layers'][string]

function baseLayer(id: string): {
  id: string
  name: string
  parentId: null
  visible: boolean
  locked: boolean
  opacity: number
  blendMode: 'source-over'
  size: { width: number; height: number }
  transform: {
    x: number; y: number; scaleX: number; scaleY: number; rotation: number
    skewX: number; skewY: number; flipX: boolean; flipY: boolean; pivot: { x: number; y: number }
  }
} {
  return {
    id,
    name: id,
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'source-over',
    size: { width: 4, height: 2 },
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
  }
}

function documentWithTarget(): ReturnType<typeof createEmptyDocument> {
  const document = createEmptyDocument({ id: 'vec-doc', name: 'Vec', width: 16, height: 8, background: '#ffffff' })
  document.assets.target = {
    id: 'target', kind: 'image', mimeType: 'image/png',
    source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 16, height: 8,
  }
  document.layers.target = {
    ...baseLayer('target'),
    type: 'image',
    size: { width: 16, height: 8 },
    transform: { x: 100, y: 50, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
    assetId: 'target',
  } as Layer
  return document
}

function decode(url: string): string {
  expect(url.startsWith('data:image/svg+xml,')).toBe(true)
  return decodeURIComponent(url.slice('data:image/svg+xml,'.length))
}

function shapeLayer(partial: Partial<Layer> & { shape: 'rectangle' | 'ellipse' }): Layer {
  return {
    ...baseLayer('mask-shape'),
    type: 'shape',
    fill: { kind: 'solid', color: '#ffffff' },
    size: { width: 4, height: 2 },
    transform: { x: 104, y: 50, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
    ...partial,
  } as Layer
}

function textLayer(partial: Partial<Layer> = {}): Layer {
  return {
    ...baseLayer('mask-text'),
    type: 'text',
    text: 'A&B <"x">',
    fontFamily: 'Serif "X"',
    fontSize: 10,
    align: 'left',
    fill: { kind: 'solid', color: '#000000' },
    size: { width: 4, height: 2 },
    transform: { x: 104, y: 50, scaleX: 1, scaleY: 2, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
    ...partial,
  } as Layer
}

describe('vector mask SVG projection (shared by Leafer rendering and wand sampling)', () => {
  it('projects a rectangle in target asset space with size and transform goldens', () => {
    const document = documentWithTarget()
    const target = document.layers.target as Extract<Layer, { type: 'image' }>
    const svg = decode(createVectorMaskDataUrl(document, target, shapeLayer({ shape: 'rectangle' }))!)
    expect(svg).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="8" viewBox="0 0 16 8">'
      + '<rect width="100%" height="100%" fill="black"/>'
      + '<g transform="translate(4 0) rotate(0) scale(1 1)">'
      + '<rect width="4" height="2" rx="0" fill="white"/></g></svg>',
    )
  })

  it('projects an ellipse with canonical cx/cy/rx/ry', () => {
    const document = documentWithTarget()
    const target = document.layers.target as Extract<Layer, { type: 'image' }>
    const svg = decode(createVectorMaskDataUrl(document, target, shapeLayer({
      shape: 'ellipse', size: { width: 6, height: 3 },
    }))!)
    expect(svg).toContain('<ellipse cx="3" cy="1.5" rx="3" ry="1.5" fill="white"/>')
  })

  it('projects text with escaped copy, font size scaled by the source transform', () => {
    const document = documentWithTarget()
    const target = document.layers.target as Extract<Layer, { type: 'image' }>
    const svg = decode(createVectorMaskDataUrl(document, target, textLayer())!)
    // sourceHeight = 2 * |2| = 4 ⇒ y = 3.2；fontSize = 10 * |2| = 20。
    expect(svg).toContain('y="3.2"')
    expect(svg).toContain('font-size="20"')
    expect(svg).toContain('font-family="Serif &quot;X&quot;"')
    expect(svg).toContain('>A&amp;B &lt;&quot;x&quot;&gt;</text>')
  })

  it('honours scale, flip and rotation in the projected transform', () => {
    const document = documentWithTarget()
    const target = document.layers.target as Extract<Layer, { type: 'image' }>
    const svg = decode(createVectorMaskDataUrl(document, target, shapeLayer({
      shape: 'rectangle',
      transform: { x: 104, y: 50, scaleX: 2, scaleY: 3, rotation: 30, skewX: 0, skewY: 0, flipX: true, flipY: false, pivot: { x: 0.5, y: 0.5 } },
    }))!)
    // FIX-PIVOT-PARITY：Leafer 按左上原点旋转/缩放 ⇒ 投影也不带 pivot（与渲染器同一口径）。
    expect(svg).toContain('transform="translate(4 0) rotate(30) scale(-1 1)"')
    expect(svg).toContain('width="8" height="6"')
  })

  it('returns undefined for non-vector mask sources', () => {
    const document = documentWithTarget()
    const target = document.layers.target as Extract<Layer, { type: 'image' }>
    expect(createVectorMaskDataUrl(document, target, document.layers.target!)).toBeUndefined()
  })

  it('formats numbers deterministically and escapes the five XML characters', () => {
    expect(svgNumber(1.23456)).toBe('1.235')
    expect(svgNumber(-0.0004)).toBe('0')
    expect(svgNumber(Number.NaN)).toBe('0')
    expect(escapeSvg(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&apos;')
  })
})
