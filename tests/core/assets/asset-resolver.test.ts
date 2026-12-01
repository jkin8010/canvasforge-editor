import { describe, expect, it } from 'vitest'

import { AssetResolver } from '../../../src/core/assets/asset-resolver.js'

describe('AssetResolver', () => {
  it('resolves data assets and returns metadata', async () => {
    const resolver = new AssetResolver()
    const asset = await resolver.resolve({
      id: 'asset-1',
      kind: 'image',
      mimeType: 'text/plain',
      source: { kind: 'data', data: 'data:text/plain;base64,SGk=' },
    })

    expect(asset.id).toBe('asset-1')
    expect(asset.blob.type).toBe('text/plain')
    expect(asset.blob.size).toBe(2)
  })

  it('reports missing host assets through the host resolver', async () => {
    const resolver = new AssetResolver({
      resolveHostAsset: async () => undefined,
    })

    await expect(resolver.resolve({
      id: 'missing',
      kind: 'image',
      mimeType: 'image/png',
      source: { kind: 'host', id: 'host-missing' },
    })).rejects.toThrow(/Asset not found/)
  })
})
