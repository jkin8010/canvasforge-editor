import type { DocumentAsset } from '../document/types.js'

/** STORAGE-01：同步 object URL 注册表 + AssetSource 统一 URL 解析。 */
const localAssetUrls = new Map<string, string>()
let localAssetLoader: ((key: string) => Promise<Blob | undefined>) | undefined

export function registerLocalAssetUrl(key: string, objectUrl: string): void {
  localAssetUrls.set(key, objectUrl)
}

export function getLocalAssetUrl(key: string): string | undefined {
  return localAssetUrls.get(key)
}

export function hasLocalAssetUrl(key: string): boolean {
  return localAssetUrls.has(key)
}

/** 释放注册表并 revoke object URL（IndexedDB 中的字节不删除）。 */
export function releaseLocalAssetUrl(key: string): void {
  const url = localAssetUrls.get(key)
  if (!url) return
  localAssetUrls.delete(key)
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url)
}

export function clearLocalAssetUrls(): void {
  for (const key of [...localAssetUrls.keys()]) releaseLocalAssetUrl(key)
}

/** React 层启动时注入 IndexedDB loader；core 的 AssetResolver 默认使用它。 */
export function registerLocalAssetLoader(loader: ((key: string) => Promise<Blob | undefined>) | undefined): void {
  localAssetLoader = loader
}

export async function loadRegisteredLocalAsset(key: string): Promise<Blob | undefined> {
  return localAssetLoader?.(key)
}

/** 同步解析：data→data URL、external→url、local→注册的 object URL、host→undefined。 */
export function resolveDocumentAssetUrl(asset: Pick<DocumentAsset, 'source'> | undefined): string | undefined {
  if (!asset) return undefined
  const source = asset.source
  if (source.kind === 'data') return source.data
  if (source.kind === 'external') return source.url
  if (source.kind === 'local') return getLocalAssetUrl(source.key)
  return undefined
}
