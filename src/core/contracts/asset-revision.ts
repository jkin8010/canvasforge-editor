import type { DocumentAsset } from '../document/index.js'

export interface AssetRevision {
  id: string
  assetId: string
  sourceRevision?: string
  operation: string
  createdAt: string
  parameters?: Readonly<Record<string, unknown>>
}

export interface AssetLineage {
  sourceAssetId: string
  sourceRevision: string
  operation: string
  parameters?: Readonly<Record<string, unknown>>
}

export function getAssetRevision(asset: DocumentAsset): string {
  return asset.checksum ?? asset.revision?.id ?? asset.id
}

export function assertAssetRevision(asset: DocumentAsset, expected: string): void {
  if (getAssetRevision(asset) !== expected) {
    throw new Error(`Asset revision is stale: expected ${expected}, got ${getAssetRevision(asset)}`)
  }
}
