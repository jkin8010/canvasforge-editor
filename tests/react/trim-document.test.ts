import { describe, expect, it, vi } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { applyDocumentPatches } from '../../src/core/document/apply-document-patches.js'
import {
  createClearTrimPatches,
  createConvertTrimPatches,
  createTrimPatches,
  readTrim,
} from '../../src/react/crop/trim-document.js'
import { cropRgbaImage } from '../../src/react/crop/crop-rgba.js'
import type { RgbaImage } from '../../src/react/selection/selection-wand.js'
import { composeDocumentImage } from '../../src/react/selection/selection-wand.js'
import { exportDocumentPng } from '../../src/react/export/export-document.js'

/** CUT-07-TRIM-01：非破坏 Trim 元数据 / 导出裁剪。 */

function trimFixture(): ReturnType<typeof createEmptyDocument> {
  const document = createEmptyDocument({ id: 'trim-doc', name: 'Trim', width: 100, height: 80, background: '#ffffff' })
  const asset = { id: 'asset', kind: 'image' as const, mimeType: 'image/png', source: { kind: 'data' as const, data: 'data:image/png;base64,AA==' }, width: 100, height: 80 }
  document.assets.asset = asset
  const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  document.layers.root = {
    id: 'root', type: 'image', name: 'Root', parentId: null, visible: true, locked: false, opacity: 1,
    blendMode: 'source-over', size: { width: 60, height: 40 }, transform: { ...transform, x: 10, y: 20 }, assetId: 'asset',
  } as never
  document.layers.group = {
    id: 'group', type: 'group', name: 'Group', parentId: null, visible: true, locked: false, opacity: 1,
    blendMode: 'source-over', size: { width: 50, height: 50 }, transform: { ...transform, x: 30, y: 40 }, childIds: ['child'],
  } as never
  document.layers.child = {
    id: 'child', type: 'image', name: 'Child', parentId: 'group', visible: true, locked: false, opacity: 1,
    blendMode: 'source-over', size: { width: 20, height: 20 }, transform: { ...transform, x: 60, y: 70 }, assetId: 'asset',
  } as never
  document.rootLayerIds = ['root', 'group']
  return document
}

function rgba(width: number, height: number, decide: (x: number, y: number) => [number, number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = decide(x, y)
      const index = (y * width + x) * 4
      data[index] = pixel[0]
      data[index + 1] = pixel[1]
      data[index + 2] = pixel[2]
      data[index + 3] = pixel[3]
    }
  }
  return { width, height, data }
}

describe('trim metadata validation', () => {
  it('reads only normalized, non-in-place trim metadata', () => {
    const document = trimFixture()
    expect(readTrim(document)).toBeUndefined()
    document.extensionData = { 'canvasforge.trim': { x: 10.4, y: 9.6, width: 20.5, height: 13.4 } }
    expect(readTrim(document)).toEqual({ x: 10, y: 10, width: 21, height: 13 })
    document.extensionData = { 'canvasforge.trim': { x: -20, y: -20, width: 80, height: 80 } }
    expect(readTrim(document)).toEqual({ x: 0, y: 0, width: 60, height: 60 })
    document.extensionData = { 'canvasforge.trim': { x: 0, y: 0, width: 100, height: 80 } }
    expect(readTrim(document)).toBeUndefined()
    document.extensionData = { 'canvasforge.trim': { x: 0, y: 0, width: 0, height: 10 } }
    expect(readTrim(document)).toBeUndefined()
    document.extensionData = { 'canvasforge.trim': { x: 200, y: 200, width: 10, height: 10 } }
    expect(readTrim(document)).toBeUndefined()
  })

  it('rejects in-place and invalid trim writes without patches', () => {
    const document = trimFixture()
    expect(createTrimPatches(document, { x: 0, y: 0, width: 100, height: 80 }).applied).toBe(false)
    expect(createTrimPatches(document, { x: 0, y: 0, width: 100, height: 80 }).reason).toBe('in-place')
    expect(createTrimPatches(document, { x: 300, y: 300, width: 20, height: 20 }).applied).toBe(false)
    expect(createTrimPatches(document, { x: 300, y: 300, width: 20, height: 20 }).patches).toEqual([])
  })
})

describe('trim patches', () => {
  it('writes trim metadata without touching the canvas or layers', () => {
    const document = trimFixture()
    const before = JSON.stringify(document)
    const result = createTrimPatches(document, { x: 12, y: 8, width: 40, height: 30 })
    expect(result.applied).toBe(true)
    expect(result.patches.length).toBe(1)
    expect(JSON.stringify(document)).toBe(before)
    const trimmed = applyDocumentPatches(document, result.patches as never)
    expect(trimmed.extensionData?.['canvasforge.trim']).toEqual({ x: 12, y: 8, width: 40, height: 30 })
    expect(trimmed.canvas).toEqual(document.canvas)
    expect(trimmed.layers.root!.transform).toEqual(document.layers.root!.transform)
    expect(trimmed.layers.child!.transform).toEqual(document.layers.child!.transform)
    expect(trimmed.assets).toEqual(document.assets)
    // 重复写入更新现有元数据（replace）。
    const updated = applyDocumentPatches(trimmed, createTrimPatches(trimmed, { x: 20, y: 10, width: 30, height: 20 }).patches as never)
    expect(updated.extensionData?.['canvasforge.trim']).toEqual({ x: 20, y: 10, width: 30, height: 20 })
  })

  it('clears trim metadata and reports missing state', () => {
    const plain = trimFixture()
    expect(createClearTrimPatches(plain).applied).toBe(false)
    expect(createClearTrimPatches(plain).reason).toBe('missing')
    const trimmed = applyDocumentPatches(plain, createTrimPatches(plain, { x: 12, y: 8, width: 40, height: 30 }).patches as never)
    const cleared = applyDocumentPatches(trimmed, createClearTrimPatches(trimmed).patches as never)
    expect(cleared.extensionData).toEqual({})
    expect(cleared.canvas).toEqual(plain.canvas)
  })

  it('converts the trim into a destructive crop and removes the metadata', () => {
    const document = trimFixture()
    const trimmed = applyDocumentPatches(document, createTrimPatches(document, { x: 20, y: 10, width: 40, height: 30 }).patches as never)
    const result = createConvertTrimPatches(trimmed)
    expect(result.applied).toBe(true)
    const converted = applyDocumentPatches(trimmed, result.patches as never)
    expect(converted.canvas).toEqual({ ...converted.canvas, width: 40, height: 30 })
    expect(converted.extensionData?.['canvasforge.trim']).toBeUndefined()
    // 图层按裁切原点平移。
    expect(converted.layers.root!.transform.x).toBe(-10)
    expect(converted.layers.child!.transform.x).toBe(40)
  })

  it('rejects invalid trim conversion without patches', () => {
    const document = trimFixture()
    const result = createConvertTrimPatches(document)
    expect(result.applied).toBe(false)
    expect(result.patches).toEqual([])
  })
})

describe('cropRgbaImage', () => {
  it('copies the requested rows/columns into a new image', () => {
    const image = rgba(4, 3, (x, y) => [x * 10, y * 10, 5, 255])
    const cropped = cropRgbaImage(image, { x: 1, y: 1, width: 2, height: 2 })
    expect(cropped.width).toBe(2)
    expect(cropped.height).toBe(2)
    expect(Array.from(cropped.data.slice(0, 4))).toEqual([10, 10, 5, 255])
    expect(Array.from(cropped.data.slice(4, 8))).toEqual([20, 10, 5, 255])
    expect(Array.from(cropped.data.slice(8, 12))).toEqual([10, 20, 5, 255])
    expect(Array.from(cropped.data.slice(12, 16))).toEqual([20, 20, 5, 255])
  })

  it('clamps out-of-bounds rectangles and ignores full/invalid ones', () => {
    const image = rgba(4, 3, (x, y) => [x, y, 0, 255])
    const clamped = cropRgbaImage(image, { x: -1, y: -1, width: 3, height: 3 })
    expect(clamped.width).toBe(2)
    expect(clamped.height).toBe(2)
    expect(cropRgbaImage(image, { x: 0, y: 0, width: 4, height: 3 })).toBe(image)
    expect(cropRgbaImage(image, { x: 0, y: 0, width: 0, height: 3 })).toBe(image)
    expect(cropRgbaImage(image, { x: 10, y: 10, width: 3, height: 3 })).toBe(image)
  })
})

describe('export applies trim metadata', () => {
  function trimExportDocument(): { document: ReturnType<typeof createEmptyDocument>; assets: Record<string, RgbaImage> } {
    const document = createEmptyDocument({ id: 'trim-export', name: 'Trim Export', width: 8, height: 8, background: '#ffffff' })
    document.extensionData = { 'canvasforge.trim': { x: 2, y: 1, width: 4, height: 3 } }
    const asset = { id: 'bottom', kind: 'image' as const, mimeType: 'image/png', source: { kind: 'data' as const, data: 'data:image/png;base64,AA==' }, width: 8, height: 8 }
    document.assets.bottom = asset
    const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
    document.layers.bottom = {
      id: 'bottom', type: 'image', name: 'Bottom', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 8, height: 8 }, transform: { ...transform }, assetId: 'bottom',
    } as never
    document.rootLayerIds = ['bottom']
    const image = rgba(8, 8, (x, y) => [x * 4, y * 4, 0, 255])
    return { document, assets: { bottom: image } }
  }

  it('crops the composed image to the trim size before the processor encodes it', async () => {
    const { document, assets } = trimExportDocument()
    let captured: RgbaImage | undefined
    const processor = {
      export: vi.fn(async (input: { source: { width: number; height: number; mimeType: string }; format: string }) => {
        expect(input.format).toBe('image/png')
        expect(input.source.mimeType).toBe('image/png')
        expect(input.source.width).toBe(4)
        expect(input.source.height).toBe(3)
        return new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' })
      }),
    }
    const result = await exportDocumentPng({
      document,
      processor: processor as never,
      resolver: { loadAsset: async (id) => assets[id], loadDataUrl: async () => undefined },
      encodePng: async (image) => { captured = image; return new Blob([new Uint8Array([1])], { type: 'image/png' }) },
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.width).toBe(4)
      expect(result.height).toBe(3)
    }
    expect(captured).toBeDefined()
    expect(captured!.width).toBe(4)
    expect(captured!.height).toBe(3)
    // 导出像素 = 合成图在 trim 原点处的裁剪（行/列都正确）。
    const composed = await composeDocumentImage({ document, images: new Map([['bottom', assets.bottom!]]) })
    const expected = cropRgbaImage(composed.image, { x: 2, y: 1, width: 4, height: 3 })
    expect([...captured!.data]).toEqual([...expected.data])
  })
})
