import type { DocumentAsset } from '../document/index.js'
import { loadRegisteredLocalAsset } from './local-assets.js'

export interface ResolvedAsset {
  id: string
  blob: Blob
  source: DocumentAsset['source']
}

export interface AssetResolverOptions {
  resolveHostAsset?: (id: string) => Promise<Blob | undefined>
  resolveLocalAsset?: (key: string) => Promise<Blob | undefined>
  fetchExternalAsset?: (url: string) => Promise<Blob>
}

export class AssetResolver {
  constructor(private readonly options: AssetResolverOptions = {}) {}

  async resolve(asset: DocumentAsset): Promise<ResolvedAsset> {
    const blob = await this.resolveBlob(asset)
    return { id: asset.id, blob, source: asset.source }
  }

  private async resolveBlob(asset: DocumentAsset): Promise<Blob> {
    if (asset.source.kind === 'data') {
      const comma = asset.source.data.indexOf(',')
      if (comma < 0) throw new Error(`Invalid data asset: ${asset.id}`)
      const header = asset.source.data.slice(0, comma)
      const body = asset.source.data.slice(comma + 1)
      const isBase64 = header.endsWith(';base64')
      const bytes = isBase64
        ? Uint8Array.from(atob(body), (character) => character.charCodeAt(0))
        : new TextEncoder().encode(decodeURIComponent(body))
      return new Blob([bytes], { type: asset.mimeType })
    }
    if (asset.source.kind === 'local') {
      const loader = this.options.resolveLocalAsset ?? loadRegisteredLocalAsset
      const localBlob = await loader(asset.source.key)
      if (!localBlob) throw new Error(`Local asset not found: ${asset.id} (${asset.source.key})`)
      return localBlob
    }
    const blob = asset.source.kind === 'host'
      ? await this.options.resolveHostAsset?.(asset.source.id)
      : await (this.options.fetchExternalAsset
        ? this.options.fetchExternalAsset(asset.source.url)
        : fetch(asset.source.url).then((response) => {
          if (!response.ok) throw new Error(`Asset request failed: ${response.status}`)
          return response.blob()
        }))
    if (!blob) throw new Error(`Asset not found: ${asset.id}`)
    return blob
  }
}

