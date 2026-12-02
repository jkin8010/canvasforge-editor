import { describe, expect, it } from 'vitest'

import { createEmptyDocument, type EditorDocument } from '../../src/core/index.js'
import { composeDocumentImage } from '../../src/react/selection/selection-wand.js'
import { clippingLayers, resolveClippingBase } from '../../src/react/clipping/clipping.js'

/** CLIP-RENDER-01：base 解析 + alpha 裁剪语义。 */

const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }

function image(width: number, height: number, pixel: (x: number, y: number) => [number, number, number, number]) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set(pixel(x, y), (y * width + x) * 4)
  return { width, height, data }
}

function fixture(options: { baseOpacity?: number; disabled?: boolean } = {}): EditorDocument {
  const document = createEmptyDocument({ id: 'clip-doc', name: 'Clip', width: 10, height: 10, background: 'transparent' })
  document.assets.base = { id: 'base', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 10, height: 10 } as never
  document.assets.clip = { id: 'clip', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 10, height: 10 } as never
  document.layers.base = { id: 'base', type: 'image', name: 'Base', parentId: null, visible: true, locked: false, opacity: options.baseOpacity ?? 1, blendMode: 'source-over', size: { width: 10, height: 10 }, transform, assetId: 'base' } as never
  document.layers.clip = { id: 'clip', type: 'image', name: 'Clip', parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 10, height: 10 }, transform, assetId: 'clip', clipping: { enabled: true, baseLayerId: 'base' } } as never
  document.rootLayerIds = ['base', 'clip']
  if (options.disabled) (document.layers.clip as unknown as { clipping: { enabled: boolean } }).clipping = { enabled: false }
  return document
}

const baseImage = image(10, 10, (x) => x < 5 ? [0, 200, 0, 255] : [0, 0, 0, 0])
const clipImage = image(10, 10, () => [255, 0, 0, 255])
const images = new Map([['base', baseImage], ['clip', clipImage]])

describe('resolveClippingBase', () => {
  it('resolves explicit and below-visible bases, rejects missing/self/cycles', () => {
    const document = fixture()
    expect(resolveClippingBase(document, 'clip')).toEqual({ enabled: true, baseLayerId: 'base' })
    ;(document.layers.clip as unknown as { clipping: { enabled: boolean } }).clipping = { enabled: true }
    expect(resolveClippingBase(document, 'clip')).toEqual({ enabled: true, baseLayerId: 'base' })
    ;(document.layers.base as unknown as { visible: boolean }).visible = false
    expect(resolveClippingBase(document, 'clip')).toMatchObject({ enabled: true, diagnostic: { code: 'CLIPPING_NO_BASE' } })
    ;(document.layers.base as unknown as { visible: boolean }).visible = true
    ;(document.layers.clip as unknown as { clipping: { enabled: boolean; baseLayerId: string } }).clipping = { enabled: true, baseLayerId: 'clip' }
    expect(resolveClippingBase(document, 'clip')).toMatchObject({ diagnostic: { code: 'CLIPPING_SELF' } })
    ;(document.layers.clip as unknown as { clipping: { enabled: boolean; baseLayerId: string } }).clipping = { enabled: true, baseLayerId: 'base' }
    ;(document.layers.base as unknown as { clipping: { enabled: boolean; baseLayerId: string } }).clipping = { enabled: true, baseLayerId: 'clip' }
    expect(resolveClippingBase(document, 'clip')).toMatchObject({ diagnostic: { code: 'CLIPPING_CYCLE' } })
    ;(document.layers.clip as unknown as { clipping: { enabled: boolean } }).clipping = { enabled: false }
    expect(resolveClippingBase(document, 'clip')).toEqual({ enabled: false })
  })

  it('resolves the previous visible sibling when no explicit base is set', () => {
    const document = fixture()
    document.rootLayerIds = ['base', 'hidden', 'clip']
    document.layers.hidden = { ...document.layers.base, id: 'hidden', name: 'Hidden', visible: false } as never
    ;(document.layers.clip as unknown as { clipping: { enabled: boolean } }).clipping = { enabled: true }
    expect(resolveClippingBase(document, 'clip')).toEqual({ enabled: true, baseLayerId: 'base' })
  })

  it('never hands consumers a base it could not resolve', () => {
    const document = fixture()
    // 正常解析：出现在列表里，且 base 真实存在。
    expect(clippingLayers(document)).toEqual([{ layerId: 'clip', baseLayerId: 'base' }])
    // base 被写成一个不存在的 id：解析带 CLIPPING_BASE_MISSING 诊断，绝不能出现在列表里。
    ;(document.layers.clip as unknown as { clipping: { enabled: boolean; baseLayerId: string } }).clipping = { enabled: true, baseLayerId: 'ghost' }
    expect(clippingLayers(document)).toEqual([])
    expect(resolveClippingBase(document, 'clip')).toMatchObject({ diagnostic: { code: 'CLIPPING_BASE_MISSING' } })
  })
})

describe('composeDocumentImage clipping', () => {
  it('clips clipped layer alpha to base effective alpha; outside base is transparent', async () => {
    const result = await composeDocumentImage({ document: fixture(), images, yieldControl: async () => {} })
    const at = (x: number, y: number) => [...result.image.data.slice((y * 10 + x) * 4, (y * 10 + x) * 4 + 4)]
    expect(at(2, 2)).toEqual([255, 0, 0, 255])
    expect(at(8, 2)[3]).toBe(0)
  })

  it('uses base opacity and base raster mask as effective alpha; clipping disabled restores full layer', async () => {
    const halved = await composeDocumentImage({ document: fixture({ baseOpacity: 0.5 }), images, yieldControl: async () => {} })
    const at = (x: number, y: number) => [...halved.image.data.slice((y * 10 + x) * 4, (y * 10 + x) * 4 + 4)]
    expect(at(2, 2)[3]).toBeLessThan(255)
    expect(at(8, 2)[3]).toBe(0)

    const masked = fixture()
    masked.assets.mask = { id: 'mask', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 10, height: 10 } as never
    ;(masked.layers.base as unknown as { mask: unknown }).mask = { id: 'base-mask', assetId: 'mask', inverted: false, enabled: true }
    const maskImage = image(10, 10, (x) => x >= 5 ? [255, 255, 255, 255] : [0, 0, 0, 255])
    const baseFull = image(10, 10, () => [0, 200, 0, 255])
    const result = await composeDocumentImage({ document: masked, images: new Map([...images, ['base', baseFull], ['mask', maskImage]]), maskImages: new Map([['base', maskImage]]), yieldControl: async () => {} })
    const pixel = (x: number, y: number) => [...result.image.data.slice((y * 10 + x) * 4, (y * 10 + x) * 4 + 4)]
    expect(pixel(2, 2)[3]).toBe(0)
    expect(pixel(8, 2)).toEqual([255, 0, 0, 255])

    const disabled = await composeDocumentImage({ document: fixture({ disabled: true }), images, yieldControl: async () => {} })
    expect([...disabled.image.data.slice((2 * 10 + 8) * 4, (2 * 10 + 8) * 4 + 4)]).toEqual([255, 0, 0, 255])
  })
})
