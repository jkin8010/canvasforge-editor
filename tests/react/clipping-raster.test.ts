import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import {
  CLIPPING_RASTER_MAX_DIMENSION,
  CLIPPING_RASTER_MAX_PIXELS,
  ClippingRasterCache,
  assetContentHash,
  clippingBaseAlphaCacheKey,
  clippingContentCacheKey,
  clippingRasterCacheKey,
  multiplyClippingAlpha,
  renderClippedLayerTexture,
  resolveClippingRasterResolution,
} from '../../src/react/clipping/clipping-raster.js'

const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0, y: 0 } }

function document(width = 20, height = 10) {
  const doc = createEmptyDocument({ id: 'raster', name: 'Raster', width, height, background: '#fff' })
  doc.assets.base = { id: 'base', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width, height } as never
  doc.assets.clip = { id: 'clip', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width, height } as never
  doc.layers.base = { id: 'base', type: 'image', name: 'Base', parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width, height }, transform, assetId: 'base' } as never
  doc.layers.clip = { id: 'clip', type: 'image', name: 'Clip', parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width, height }, transform, assetId: 'clip', clipping: { enabled: true, baseLayerId: 'base' } } as never
  doc.rootLayerIds = ['base', 'clip']
  return doc
}

describe('clipping raster', () => {
  it('multiplies alpha only and keeps RGB', () => {
    const content = { width: 2, height: 1, data: new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 128]) }
    const base = { width: 2, height: 1, data: new Uint8ClampedArray([0, 0, 0, 128, 0, 0, 0, 255]) }
    const mixed = multiplyClippingAlpha(content, base)
    expect([...mixed.data]).toEqual([10, 20, 30, 128, 40, 50, 60, 128])
  })

  it('keys include layer/base/visibility/opacity/order and canvas/scale', () => {
    const doc = document()
    const key = clippingRasterCacheKey(doc, 'clip', 'base', 1)
    expect(clippingRasterCacheKey(doc, 'clip', 'base', 1)).toBe(key)
    ;(doc.layers.base as unknown as { opacity: number }).opacity = 0.5
    expect(clippingRasterCacheKey(doc, 'clip', 'base', 1)).not.toBe(key)
    expect(clippingRasterCacheKey(doc, 'clip', 'base', 2)).not.toBe(key)
    doc.rootLayerIds = ['clip', 'base']
    expect(clippingRasterCacheKey(doc, 'clip', 'base', 1)).not.toBe(key)
  })

  it('evicts LRU entries and auto-downsamples huge canvases instead of failing', async () => {
    const cache = new ClippingRasterCache(2, 100)
    const entry = { ok: true as const, layerId: 'clip', baseLayerId: 'base', dataUrl: 'data:image/png;base64,AA==', width: 10, height: 10, cacheKey: 'k', cached: false }
    cache.set('a', entry, 10); cache.set('b', entry, 10); cache.set('c', entry, 10)
    expect(cache.size).toBe(2)
    expect(cache.get('a')).toBeUndefined()
    expect(cache.get('c')?.cached).toBe(true)

    // CLIP-EDGE-02：超过 4096px / 16MP 时**自动降采样**（纯函数层可断言，不再直接报 TOO_LARGE）；
    // 只有无法满足的极限（如下限以下）才保留明确诊断。渲染本身在 node 环境无 canvas，
    // 因此这里断言分辨率解析而不是像素输出（浏览器 E2E 覆盖真实像素）。
    const huge = document(5000, 5000)
    const resolution = resolveClippingRasterResolution(huge, 1)!
    expect(resolution.downsampled).toBe(true)
    expect(resolution.width).toBeLessThanOrEqual(CLIPPING_RASTER_MAX_DIMENSION)
    expect(resolution.width * resolution.height).toBeLessThanOrEqual(CLIPPING_RASTER_MAX_PIXELS)
    expect(await renderClippedLayerTexture(huge, 'clip', { maxPixels: 1 })).toEqual({ ok: false, error: 'CLIPPING_RASTER_TOO_LARGE' })
  })

  it('invalidates content and base keys when an ancestor group transform changes', () => {
    // CLIP-EDGE-02：overlay 在文档空间烘焙，父组 scale/rotation 通过文档矩阵参与烘焙 ⇒
    // 父组变换变化必须让内容/base 纹理失效，否则画面会滞后于文档（旧纹理命中缓存）。
    const doc = createEmptyDocument({ id: 'nested', name: 'Nested', width: 40, height: 20, background: '#fff' })
    doc.layers.group = { id: 'group', type: 'group', name: 'Group', parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 40, height: 20 }, transform: { ...transform, rotation: 12, scaleX: 1.25, scaleY: 1.25 }, childIds: ['clip'] } as never
    doc.layers.base = { id: 'base', type: 'image', name: 'Base', parentId: 'group', visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 40, height: 20 }, transform, assetId: 'base' } as never
    doc.layers.clip = { id: 'clip', type: 'text', name: 'Clip', parentId: 'group', visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 10, height: 10 }, transform, text: 'A', fontFamily: 'sans-serif', fontSize: 10, align: 'left', fill: { kind: 'solid', color: '#000' }, clipping: { enabled: true, baseLayerId: 'base' } } as never
    doc.rootLayerIds = ['group']
    const contentKey = clippingContentCacheKey(doc, 'clip', 1)
    const baseKey = clippingBaseAlphaCacheKey(doc, 'base', 1)
    ;(doc.layers.group as unknown as { transform: { rotation: number } }).transform.rotation = 37
    expect(clippingContentCacheKey(doc, 'clip', 1), 'content key must follow ancestor transform').not.toBe(contentKey)
    expect(clippingBaseAlphaCacheKey(doc, 'base', 1), 'base key must follow ancestor transform').not.toBe(baseKey)
  })

  it('invalidates the cache when asset bytes change but their length stays the same', () => {
    const doc = document()
    const before = clippingRasterCacheKey(doc, 'clip', 'base', 1)
    const clipAsset = doc.assets.clip!
    const firstHash = assetContentHash(clipAsset)
    const data = (clipAsset.source as unknown as { data: string }).data
    // 同长度不同内容（最后一个 base64 字符变化）；补丁式替换资产对象（与真实文档一致）
    const changed = { ...clipAsset, source: { ...(clipAsset.source as object), data: `${data.slice(0, -1)}B` } }
    doc.assets.clip = changed as never
    expect(assetContentHash(changed as never)).not.toBe(firstHash)
    expect(clippingRasterCacheKey(doc, 'clip', 'base', 1)).not.toBe(before)
    // 结构签名（id/size/mime/checksum）完全没变，只有内容 hash 能区分
    expect((doc.assets.clip as unknown as { width: number }).width).toBe(20)
    expect((doc.assets.clip as unknown as { checksum?: string }).checksum).toBeUndefined()
  })

  it('resolves resolution with auto-downsampling while keeping the aspect ratio', () => {
    const doc = document(8000, 4000)
    const resolution = resolveClippingRasterResolution(doc, 1)
    expect(resolution).toBeDefined()
    expect(resolution!.downsampled).toBe(true)
    expect(resolution!.width).toBeLessThanOrEqual(CLIPPING_RASTER_MAX_DIMENSION)
    expect(resolution!.height).toBeLessThanOrEqual(CLIPPING_RASTER_MAX_DIMENSION)
    expect(resolution!.width * resolution!.height).toBeLessThanOrEqual(CLIPPING_RASTER_MAX_PIXELS)
    expect(resolution!.width / resolution!.height).toBeCloseTo(2, 1)
    // 正常尺寸不降采样
    const small = resolveClippingRasterResolution(document(200, 100), 1)
    expect(small!.downsampled).toBe(false)
    expect(small!.width).toBe(200)
    expect(small!.height).toBe(100)
    // 请求缩放 2x 超限时也降采样
    const scaled = resolveClippingRasterResolution(document(3000, 2000), 2)
    expect(scaled!.downsampled).toBe(true)
    expect(scaled!.width).toBeLessThanOrEqual(CLIPPING_RASTER_MAX_DIMENSION)
    // 无法满足的下限 ⇒ 诊断
    expect(resolveClippingRasterResolution(doc, 1, 1, 1)).toBeUndefined()
  })
  it('keeps content and base-alpha cache keys independent', () => {
    const doc = document()
    const content = clippingContentCacheKey(doc, 'clip', 1)
    const base = clippingBaseAlphaCacheKey(doc, 'base', 1)
    ;(doc.layers.base as unknown as { opacity: number }).opacity = 0.5
    expect(clippingBaseAlphaCacheKey(doc, 'base', 1)).not.toBe(base)
    expect(clippingContentCacheKey(doc, 'clip', 1)).toBe(content)
    ;(doc.layers.clip as unknown as { opacity: number }).opacity = 0.25
    expect(clippingContentCacheKey(doc, 'clip', 1)).not.toBe(content)
    expect(clippingBaseAlphaCacheKey(doc, 'base', 1)).not.toBe(base)
  })

})
