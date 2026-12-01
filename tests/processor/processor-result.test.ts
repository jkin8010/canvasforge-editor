import { describe, expect, it } from 'vitest'
import { createEmptyDocument } from '../../src/core/document/create-empty-document.js'
import { applyDocumentPatches } from '../../src/core/document/apply-document-patches.js'
import type { ImageLayer } from '../../src/core/document/types.js'
import { createProcessorAssetPatches, createProcessorResultPatches } from '../../src/processor/index.js'

function documentWithImage() {
  const document = createEmptyDocument({ id: 'doc-1', name: 'Test', width: 100, height: 100 })
  document.assets.original = {
    id: 'original',
    kind: 'image',
    mimeType: 'image/png',
    source: { kind: 'data', data: 'data:image/png;base64,b3JpZ2luYWw=' },
    width: 10,
    height: 20,
  }
  const layer: ImageLayer = {
    id: 'image-1', type: 'image', name: 'Image', parentId: null, visible: true, locked: false,
    opacity: 1, blendMode: 'source-over', size: { width: 10, height: 20 },
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
    assetId: 'original',
  }
  document.layers[layer.id] = layer
  document.rootLayerIds.push(layer.id)
  return document
}

describe('processor result document patches', () => {
  it('adds a data asset and redirects the image layer', async () => {
    const document = documentWithImage()
    const result = await createProcessorResultPatches(document, 'image-1', {
      assetId: 'processed', blob: new Blob(['processed'], { type: 'image/webp' }),
      width: 20, height: 30, mimeType: 'image/webp', sourceOperation: 'filter',
    })
    const next = applyDocumentPatches(document, result.patches)

    expect(next.layers['image-1']?.type).toBe('image')
    expect((next.layers['image-1'] as ImageLayer).assetId).toBe('image-1:processed:processed')
    expect(next.assets[result.assetId]).toMatchObject({ width: 20, height: 30, mimeType: 'image/webp' })
    expect(next.assets[result.assetId]?.source).toEqual({ kind: 'data', data: 'data:image/webp;base64,cHJvY2Vzc2Vk' })
  })

  it('rejects non-image targets before creating patches', async () => {
    const document = documentWithImage()
    document.layers['image-1'] = { ...document.layers['image-1']!, type: 'text', text: 'Text', fontFamily: 'sans-serif', fontSize: 12, fill: { kind: 'solid', color: '#000' }, align: 'left' } as never
    await expect(createProcessorResultPatches(document, 'image-1', {
      assetId: 'processed', blob: new Blob(['x']), width: 1, height: 1, mimeType: 'image/png',
    })).rejects.toThrow('requires an image layer')
  })

  it('keeps matte and decontamination submissions isolated', async () => {
    const document = documentWithImage()
    document.assets['mask-1'] = {
      id: 'mask-1', kind: 'image', mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,bWFza09yaWdpbmFs' }, width: 10, height: 20,
    }
    document.layers['image-1'] = {
      ...document.layers['image-1']!,
      mask: { id: 'mask-attachment', assetId: 'mask-1', enabled: true, inverted: false },
    } as ImageLayer

    const mattePatches = await createProcessorAssetPatches('mask-1', {
      assetId: 'matte', blob: new Blob(['matte'], { type: 'image/png' }),
      width: 10, height: 20, mimeType: 'image/png', sourceOperation: 'guided-matting',
    })
    const afterMatte = applyDocumentPatches(document, mattePatches)
    expect(afterMatte.layers['image-1']).toEqual(document.layers['image-1'])
    expect(afterMatte.assets['original']?.source).toEqual(document.assets['original']?.source)
    expect(afterMatte.assets['mask-1']?.source).toEqual({ kind: 'data', data: 'data:image/png;base64,bWF0dGU=' })

    const decontamPatches = await createProcessorResultPatches(document, 'image-1', {
      assetId: 'decontaminated', blob: new Blob(['decontaminated'], { type: 'image/webp' }),
      width: 10, height: 20, mimeType: 'image/webp', sourceOperation: 'decontaminate-color',
    })
    const afterDecontam = applyDocumentPatches(document, decontamPatches.patches)
    expect((afterDecontam.layers['image-1'] as ImageLayer).mask).toEqual(document.layers['image-1'] && (document.layers['image-1'] as ImageLayer).mask)
    expect((afterDecontam.layers['image-1'] as ImageLayer).assetId).toBe(decontamPatches.assetId)
    expect(afterDecontam.assets['mask-1']?.source).toEqual(document.assets['mask-1']?.source)
  })
})
