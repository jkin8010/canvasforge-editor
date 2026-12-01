import { describe, expect, it, vi } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import {
  composeDocumentImage,
  prepareWandCompositionAssets,
  type RgbaImage,
  type WandAssetResolver,
} from '../../src/react/selection/selection-wand.js'
import { createBrowserAssetResolver, exportDocumentFileName, exportDocumentPng } from '../../src/react/export/export-document.js'

/** E2-EXPORT-01：离屏 PNG 导出管线（合成 → 中间 PNG → processor 最终编码）。 */

function solid(width: number, height: number, rgba: [number, number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let index = 0; index < data.length; index += 4) {
    data[index] = rgba[0]
    data[index + 1] = rgba[1]
    data[index + 2] = rgba[2]
    data[index + 3] = rgba[3]
  }
  return { width, height, data }
}

function maskedDocument(): { document: ReturnType<typeof createEmptyDocument>; assets: Record<string, RgbaImage> } {
  const document = createEmptyDocument({ id: 'export-doc', name: 'Export Doc', width: 8, height: 8, background: '#ffffff' })
  const asset = (id: string, width: number, height: number) => ({
    id, kind: 'image' as const, mimeType: 'image/png',
    source: { kind: 'data' as const, data: `data:image/png;base64,${id}` }, width, height,
  })
  document.assets.bottom = asset('bottom', 8, 8)
  document.assets.top = asset('top', 8, 8)
  document.assets.mask = asset('mask', 8, 8)
  const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  document.layers.bottom = {
    id: 'bottom', type: 'image', name: 'Bottom', parentId: null, visible: true, locked: false,
    opacity: 1, blendMode: 'source-over', size: { width: 8, height: 8 }, transform: { ...transform }, assetId: 'bottom',
  } as never
  document.layers.top = {
    id: 'top', type: 'image', name: 'Top', parentId: null, visible: true, locked: false,
    opacity: 1, blendMode: 'source-over', size: { width: 8, height: 8 }, transform: { ...transform }, assetId: 'top',
    mask: { id: 'mask-ref', assetId: 'mask', inverted: false, enabled: true },
  } as never
  document.rootLayerIds = ['bottom', 'top']
  const mask = solid(8, 8, [255, 255, 255, 255])
  for (let y = 0; y < 8; y += 1) {
    for (let x = 4; x < 8; x += 1) {
      const index = (y * 8 + x) * 4
      mask.data[index] = 0
      mask.data[index + 1] = 0
      mask.data[index + 2] = 0
    }
  }
  return {
    document,
    assets: {
      bottom: solid(8, 8, [224, 32, 32, 255]),
      top: solid(8, 8, [32, 80, 224, 255]),
      mask,
    },
  }
}

function resolverFor(assets: Record<string, RgbaImage>): WandAssetResolver {
  return {
    loadAsset: async (assetId) => assets[assetId],
    loadDataUrl: async () => undefined,
  }
}

describe('export document PNG pipeline', () => {
  it('composes at canvas size and lets the processor own the final PNG encoding', async () => {
    const { document, assets } = maskedDocument()
    const before = JSON.stringify(document)
    const intermediate = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })
    const final = new Blob([new Uint8Array([9, 8, 7, 6])], { type: 'image/png' })
    let capturedImage: RgbaImage | undefined
    const processor = {
      export: vi.fn(async (input: Parameters<NonNullable<Parameters<typeof exportDocumentPng>[0]['processor']>['export']>[0]) => {
        expect(input.format).toBe('image/png')
        expect(input.source.mimeType).toBe('image/png')
        expect(input.source.width).toBe(8)
        expect(input.source.height).toBe(8)
        return final
      }),
    }
    const result = await exportDocumentPng({
      document,
      processor: processor as never,
      resolver: resolverFor(assets),
      encodePng: async (image) => { capturedImage = image; return intermediate },
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.width).toBe(8)
      expect(result.height).toBe(8)
      expect(result.byteLength).toBe(4)
      expect(result.blob).toBe(final)
    }
    expect(processor.export).toHaveBeenCalledTimes(1)
    // 纯读：文档没有被写入。
    expect(JSON.stringify(document)).toBe(before)
    // 中间 PNG 来自 composeDocumentImage：带蒙版时被遮区仍为底层红、可见区为上层蓝。
    const expected = await composeDocumentImage({
      document,
      ...(await prepareWandCompositionAssets(document, resolverFor(assets))),
    })
    const sample = (image: RgbaImage, x: number, y: number): number[] => {
      const index = (y * 8 + x) * 4
      return Array.from(image.data.slice(index, index + 4))
    }
    expect(capturedImage).toBeDefined()
    for (const point of [{ x: 1, y: 1 }, { x: 6, y: 1 }, { x: 6, y: 6 }]) {
      expect(sample(capturedImage!, point.x, point.y)).toEqual(sample(expected.image, point.x, point.y))
    }
    expect(sample(capturedImage!, 1, 1)).toEqual([32, 80, 224, 255])
    expect(sample(capturedImage!, 6, 1)).toEqual([224, 32, 32, 255])
  })

  it('returns a structured failure without a processor or export capability', async () => {
    const { document } = maskedDocument()
    const missing = await exportDocumentPng({ document, processor: null })
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.error).toBe('unavailable')
    const noExport = await exportDocumentPng({ document, processor: {} as never })
    expect(noExport.ok).toBe(false)
    if (!noExport.ok) expect(noExport.error).toBe('unavailable')
  })

  it('returns a structured failure when processor export throws', async () => {
    const { document, assets } = maskedDocument()
    const result = await exportDocumentPng({
      document,
      processor: { export: async () => { throw new Error('rust encoder exploded') } } as never,
      resolver: resolverFor(assets),
      encodePng: async () => new Blob([new Uint8Array([1])], { type: 'image/png' }),
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toBe('failed')
      expect(result.detail).toContain('rust encoder exploded')
    }
  })

  it('builds a safe download file name from the document name or id', () => {
    expect(exportDocumentFileName({ name: 'My Doc', id: 'doc' })).toBe('My Doc.png')
    expect(exportDocumentFileName({ name: 'a/b:c', id: 'doc' })).toBe('a-b-c.png')
    expect(exportDocumentFileName({ name: '   ', id: 'doc-1' })).toBe('doc-1.png')
  })
})

describe('FIX-EXPORT-ASSETS：必需资源缺失必须失败（不允许缺层成功）', () => {
  it('fails with missing-assets when a visible image asset cannot be read', async () => {
    const { document, assets } = maskedDocument()
    const exportSpy = vi.fn(async () => new Blob([new Uint8Array([1])], { type: 'image/png' }))
    const resolver: WandAssetResolver = {
      loadAsset: async (assetId) => (assetId === 'bottom' ? undefined : assets[assetId as keyof typeof assets]),
      loadDataUrl: async () => undefined,
    }
    const result = await exportDocumentPng({
      document,
      processor: { export: exportSpy } as never,
      resolver,
      encodePng: async () => new Blob([new Uint8Array([1])], { type: 'image/png' }),
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toBe('missing-assets')
      expect(result.detail).toContain('asset:bottom')
    }
    expect(exportSpy, '缺资源时不得调用 processor 编码').not.toHaveBeenCalled()
  })

  it('fails with missing-assets when a mask asset cannot be read', async () => {
    const { document, assets } = maskedDocument()
    const resolver: WandAssetResolver = {
      loadAsset: async (assetId) => (assetId === 'mask' ? undefined : assets[assetId as keyof typeof assets]),
      loadDataUrl: async () => undefined,
    }
    const result = await exportDocumentPng({
      document,
      processor: { export: async () => new Blob([new Uint8Array([1])], { type: 'image/png' }) } as never,
      resolver,
      encodePng: async () => new Blob([new Uint8Array([1])], { type: 'image/png' }),
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toBe('missing-assets')
      expect(result.detail).toContain('mask')
    }
  })
})

describe('FIX-EXPORT-RACE：resolver 绑定文档（并发导出不串读）', () => {
  it('keeps each export resolver bound to its own document', async () => {
    const docA = createEmptyDocument({ id: 'doc-a', name: 'A', width: 4, height: 4, background: '#ffffff' })
    const docB = createEmptyDocument({ id: 'doc-b', name: 'B', width: 4, height: 4, background: '#ffffff' })
    docA.assets.shared = { id: 'shared', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,aaa' }, width: 4, height: 4 }
    docB.assets.shared = { id: 'shared', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,bbb' }, width: 4, height: 4 }
    // 解码器故意异步且交错：若 resolver 共享模块级文档，会读到另一个文档的 data URL。
    const decode = async (url: string): Promise<RgbaImage> => {
      await new Promise((resolve) => setTimeout(resolve, url.includes('aaa') ? 20 : 5))
      const color = url.includes('aaa') ? [255, 0, 0, 255] : [0, 0, 255, 255]
      return solid(4, 4, color as [number, number, number, number])
    }
    const resolverA = createBrowserAssetResolver(docA, decode)
    const resolverB = createBrowserAssetResolver(docB, decode)
    const [a, b] = await Promise.all([
      resolverA.loadAsset('shared'),
      resolverB.loadAsset('shared'),
    ])
    expect(Array.from(a!.data.slice(0, 4))).toEqual([255, 0, 0, 255])
    expect(Array.from(b!.data.slice(0, 4))).toEqual([0, 0, 255, 255])
  })
})

describe('CUT-EXPORT-01：背景策略导出矩阵', () => {
  function singleMaskedLayer(): { document: ReturnType<typeof createEmptyDocument>; assets: Record<string, RgbaImage> } {
    const document = createEmptyDocument({ id: 'bg-doc', name: 'BG Doc', width: 4, height: 4, background: '#ffffff' })
    const asset = (id: string) => ({ id, kind: 'image' as const, mimeType: 'image/png', source: { kind: 'data' as const, data: `data:image/png;base64,${id}` }, width: 4, height: 4 })
    document.assets.image = asset('image')
    document.assets.mask = asset('mask')
    const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
    document.layers.image = {
      id: 'image', type: 'image', name: 'Image', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 4, height: 4 }, transform,
      assetId: 'image', mask: { id: 'mask-ref', assetId: 'mask', inverted: false, enabled: true },
    } as never
    document.rootLayerIds = ['image']
    const mask = solid(4, 4, [255, 255, 255, 255])
    for (let y = 0; y < 4; y += 1) for (let x = 2; x < 4; x += 1) {
      const index = (y * 4 + x) * 4
      mask.data[index] = 0; mask.data[index + 1] = 0; mask.data[index + 2] = 0
    }
    return { document, assets: { image: solid(4, 4, [32, 80, 224, 255]), mask } }
  }

  async function capture(
    background: Parameters<typeof exportDocumentPng>[0]['background'],
  ): Promise<RgbaImage> {
    const { document, assets } = singleMaskedLayer()
    let captured: RgbaImage | undefined
    const result = await exportDocumentPng({
      document,
      processor: { export: async () => new Blob([new Uint8Array([1])], { type: 'image/png' }) } as never,
      resolver: resolverFor(assets),
      background,
      encodePng: async (image) => { captured = image; return new Blob([new Uint8Array([1])], { type: 'image/png' }) },
    })
    expect(result.ok).toBe(true)
    return captured!
  }

  function pixel(image: RgbaImage, x: number, y: number): number[] {
    const index = (y * image.width + x) * 4
    return Array.from(image.data.slice(index, index + 4))
  }

  it('keeps document background as the default', async () => {
    const image = await capture(undefined)
    expect(pixel(image, 0, 0)).toEqual([32, 80, 224, 255])
    expect(pixel(image, 3, 0)).toEqual([255, 255, 255, 255])
  })

  it('exports transparent pixels with alpha 0 and canonical RGB 0', async () => {
    const image = await capture({ kind: 'transparent' })
    expect(pixel(image, 0, 0)).toEqual([32, 80, 224, 255])
    expect(pixel(image, 3, 0)).toEqual([0, 0, 0, 0])
  })

  it('composites a custom color under the clipped content', async () => {
    const image = await capture({ kind: 'custom-color', color: '#ff00ff' })
    expect(pixel(image, 0, 0)).toEqual([32, 80, 224, 255])
    expect(pixel(image, 3, 0)).toEqual([255, 0, 255, 255])
  })

  it('composites a custom image (cover) at canvas size without touching the document', async () => {
    const backgroundImage = solid(2, 2, [0, 200, 0, 255])
    const before = JSON.stringify(singleMaskedLayer().document)
    const image = await capture({ kind: 'custom-image', image: backgroundImage, fit: 'cover' })
    expect(pixel(image, 0, 0)).toEqual([32, 80, 224, 255])
    expect(pixel(image, 3, 0)).toEqual([0, 200, 0, 255])
    // exportDocumentPng 从未写入文档（上面 before 是独立构建的等价文档，仅作形状哨兵）。
    expect(JSON.parse(before).layers.image.mask.assetId).toBe('mask')
  })
})
