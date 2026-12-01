import type { DocumentAsset } from '../../core/index.js'

/** STORAGE-03：图片导入的本地资产阈值/回退选择（纯函数）。 */
export interface ImportedImageLocalAsset {
  readonly key: string
  readonly mimeType: string
  readonly byteSize: number
  readonly checksum?: string
}

export interface ImportedImageSourceResult {
  readonly source: DocumentAsset['source']
  readonly fallback: boolean
}

export function shouldUseLocalImageAsset(byteSize: number, threshold: number): boolean {
  return Number.isFinite(byteSize) && byteSize >= Math.max(0, threshold)
}

export function selectImportedImageSource(input: {
  readonly byteSize: number
  readonly threshold: number
  readonly mimeType: string
  readonly dataUrl: string
  readonly local?: ImportedImageLocalAsset
}): ImportedImageSourceResult {
  if (shouldUseLocalImageAsset(input.byteSize, input.threshold) && input.local) {
    return {
      source: {
        kind: 'local',
        store: 'indexeddb',
        key: input.local.key,
        mimeType: input.local.mimeType || input.mimeType,
        byteSize: input.local.byteSize,
        ...(input.local.checksum ? { checksum: input.local.checksum } : {}),
      },
      fallback: false,
    }
  }
  return {
    source: { kind: 'data', data: input.dataUrl },
    fallback: shouldUseLocalImageAsset(input.byteSize, input.threshold) && !input.local,
  }
}
