import type { EditorDocument, EditorLayer, Paint } from '../../core/index.js'
import type { LocalAssetEntry } from './local-asset-store.js'

/** CACHE-01：当前文档引用的 local asset key 集合（蒙版/pattern 通过 asset id 共用资产）。 */
function collectPaintAssetIds(paint: Paint | undefined, ids: Set<string>): void {
  if (paint?.kind === 'pattern') ids.add(paint.assetId)
}

export function collectReferencedAssetIds(document: EditorDocument): Set<string> {
  const ids = new Set<string>()
  for (const layer of Object.values(document.layers) as EditorLayer[]) {
    if (layer.type === 'image') ids.add(layer.assetId)
    if (layer.type === 'text' || layer.type === 'shape' || layer.type === 'background') {
      collectPaintAssetIds(layer.fill, ids)
    }
    if (layer.type === 'shape' && layer.stroke) collectPaintAssetIds(layer.stroke, ids)
    if (layer.mask?.assetId) ids.add(layer.mask.assetId)
    const originalAssetId = (layer.mask as { originalAssetId?: unknown } | undefined)?.originalAssetId
    if (typeof originalAssetId === 'string') ids.add(originalAssetId)
  }
  return ids
}

/** 保存计划口径：打包会写入 document.assets 的全部资产，因此全部 local key 都必须保护。 */
export function collectDocumentLocalAssetKeys(document: EditorDocument): Set<string> {
  const keys = new Set<string>()
  for (const asset of Object.values(document.assets)) {
    if (asset.source.kind === 'local') keys.add(asset.source.key)
  }
  return keys
}

export function collectReferencedAssetKeys(document: EditorDocument): Set<string> {
  return collectDocumentLocalAssetKeys(document)
}

export function isAssetKeyReferenced(key: string, referencedKeys: ReadonlySet<string>): boolean {
  return referencedKeys.has(key)
}

/** 只保留未被当前文档引用的缓存条目（用于「清理未引用」）。 */
export function filterUnreferencedEntries(entries: readonly LocalAssetEntry[], referencedKeys: ReadonlySet<string>): LocalAssetEntry[] {
  return entries.filter((entry) => !referencedKeys.has(entry.key))
}

export function shortAssetKey(key: string): string {
  return key.length <= 12 ? key : `${key.slice(0, 8)}…${key.slice(-4)}`
}

export function formatAssetUpdatedAt(updatedAt: number): string {
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) return '—'
  return new Date(updatedAt).toISOString().replace('T', ' ').slice(0, 19)
}
