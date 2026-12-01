/**
 * TEX-01 纹理选择：资产列举与导入校验。
 *
 * 导入校验的每一条失败原因都必须**可区分**——UI 要分别提示类型错、体积超限、
 * 像素超限和解码失败，而不是统一显示"导入失败"。
 */

import { describe, expect, it } from 'vitest'

import { createEmptyDocument, type EditorDocument } from '../../src/core/index.js'
import {
  MAX_TEXTURE_BYTES,
  MAX_TEXTURE_PIXELS,
  listTextureAssets,
  mimeTypeFromDataUrl,
  prepareTextureFile,
  suggestTextureSize,
} from '../../src/react/texture/texture-asset-picker.js'

function documentWithAssets(assets: Record<string, { mimeType: string; width?: number; height?: number; checksum?: string }>): EditorDocument {
  const base = createEmptyDocument({ id: 'doc-1', name: 'Doc', width: 100, height: 100 })
  const record: Record<string, unknown> = {}
  for (const [assetId, asset] of Object.entries(assets)) {
    record[assetId] = {
      id: assetId,
      kind: 'image',
      mimeType: asset.mimeType,
      source: { kind: 'data', data: 'data:image/png;base64,' },
      ...(asset.width !== undefined ? { width: asset.width } : {}),
      ...(asset.height !== undefined ? { height: asset.height } : {}),
      ...(asset.checksum ? { checksum: asset.checksum } : {}),
    }
  }
  return { ...base, assets: record as never } as EditorDocument
}

/** 构造一个带 type/size 的假 File（jsdom 的 File 不支持直接设定 size）。 */
function fakeFile(size: number, type: string, name = 'tex.png'): File {
  const file = new File([''], name, { type })
  Object.defineProperty(file, 'size', { value: size })
  return file
}

describe('listTextureAssets', () => {
  it('lists bitmap assets with dimensions', () => {
    const document = documentWithAssets({
      'asset-a': { mimeType: 'image/png', width: 64, height: 32, checksum: 'rev-a' },
    })
    expect(listTextureAssets(document)).toEqual([
      { assetId: 'asset-a', label: 'asset-a · 64×32', width: 64, height: 32, revision: 'rev-a', builtin: false },
    ])
  })

  it('excludes SVG sources, which would need rasterizing first', () => {
    const document = documentWithAssets({
      svg: { mimeType: 'image/svg+xml', width: 10, height: 10 },
      png: { mimeType: 'image/png', width: 10, height: 10 },
    })
    expect(listTextureAssets(document).map((asset) => asset.assetId)).toEqual(['png'])
  })

  it('excludes the asset of the layer being textured', () => {
    // 用主体自己的图片当纹理没有意义，且会让"排除自身"的推理混乱。
    const document = documentWithAssets({
      subject: { mimeType: 'image/png', width: 10, height: 10 },
      other: { mimeType: 'image/png', width: 10, height: 10 },
    })
    expect(listTextureAssets(document, { excludeAssetId: 'subject' }).map((asset) => asset.assetId)).toEqual(['other'])
  })

  it('skips assets without dimensions', () => {
    const document = documentWithAssets({
      nosize: { mimeType: 'image/png' },
      sized: { mimeType: 'image/png', width: 10, height: 10 },
    })
    expect(listTextureAssets(document).map((asset) => asset.assetId)).toEqual(['sized'])
  })

  it('puts built-in assets first', () => {
    const document = documentWithAssets({
      zebra: { mimeType: 'image/png', width: 10, height: 10 },
      builtin: { mimeType: 'image/png', width: 10, height: 10 },
    })
    const list = listTextureAssets(document, { builtinAssetIds: ['builtin'] })
    expect(list[0]!.assetId).toBe('builtin')
    expect(list[0]!.builtin).toBe(true)
  })
})

describe('prepareTextureFile', () => {
  it('rejects unsupported mime types with a distinct reason', async () => {
    const result = await prepareTextureFile(fakeFile(100, 'image/gif'))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('unsupported-type')
  })

  it('rejects files over the byte limit before decoding them', async () => {
    const result = await prepareTextureFile(fakeFile(MAX_TEXTURE_BYTES + 1, 'image/png'))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('too-large')
  })

  it('exposes limits as named constants so UI copy cannot drift', () => {
    expect(MAX_TEXTURE_BYTES).toBe(32 * 1024 * 1024)
    expect(MAX_TEXTURE_PIXELS).toBe(4096 * 4096)
  })
})

describe('mimeTypeFromDataUrl', () => {
  it('extracts the mime type', () => {
    expect(mimeTypeFromDataUrl('data:image/jpeg;base64,AAAA')).toBe('image/jpeg')
    expect(mimeTypeFromDataUrl('data:image/webp;base64,AAAA')).toBe('image/webp')
  })

  it('falls back to png for malformed input rather than producing an invalid asset', () => {
    expect(mimeTypeFromDataUrl('not-a-data-url')).toBe('image/png')
  })
})

describe('suggestTextureSize', () => {
  it('leaves an image that is already within the limit untouched', () => {
    expect(suggestTextureSize(1024, 768)).toEqual({ width: 1024, height: 768 })
  })

  it('keeps the aspect ratio when shrinking', () => {
    // 7008×4672（用户的实际大图）应缩到接近 4:3 的尺寸，且**像素数不超限**。
    const suggested = suggestTextureSize(7008, 4672)
    expect(suggested.width * suggested.height).toBeLessThanOrEqual(MAX_TEXTURE_PIXELS)
    const originalRatio = 7008 / 4672
    expect(suggested.width / suggested.height).toBeCloseTo(originalRatio, 1)
  })

  it('shrinks by the long edge so wide images stay proportional', () => {
    const suggested = suggestTextureSize(12000, 1000)
    expect(suggested.width * suggested.height).toBeLessThanOrEqual(MAX_TEXTURE_PIXELS)
    expect(suggested.width).toBeGreaterThan(suggested.height)
  })
})
