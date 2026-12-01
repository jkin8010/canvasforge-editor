import { describe, expect, it } from 'vitest'

import { selectImportedImageSource, shouldUseLocalImageAsset } from '../../src/react/assets/image-import.js'

describe('image import local source selection', () => {
  it('uses local at/above threshold and data below it', () => {
    expect(shouldUseLocalImageAsset(100_000, 100_000)).toBe(true)
    expect(shouldUseLocalImageAsset(99_999, 100_000)).toBe(false)
    const local = selectImportedImageSource({ byteSize: 100_000, threshold: 100_000, mimeType: 'image/png', dataUrl: 'data:image/png;base64,AA==', local: { key: 'k', mimeType: 'image/png', byteSize: 100_000, checksum: 'abc' } })
    expect(local).toEqual({ source: { kind: 'local', store: 'indexeddb', key: 'k', mimeType: 'image/png', byteSize: 100_000, checksum: 'abc' }, fallback: false })
    const small = selectImportedImageSource({ byteSize: 10, threshold: 100_000, mimeType: 'image/png', dataUrl: 'data:image/png;base64,AA==' })
    expect(small.source).toEqual({ kind: 'data', data: 'data:image/png;base64,AA==' })
    expect(small.fallback).toBe(false)
  })

  it('falls back to data URL when local write did not produce an asset', () => {
    const fallback = selectImportedImageSource({ byteSize: 200_000, threshold: 100_000, mimeType: 'image/png', dataUrl: 'data:image/png;base64,AA==' })
    expect(fallback.source.kind).toBe('data')
    expect(fallback.fallback).toBe(true)
  })
})
