import type { EditorDocument } from '../core/index.js'
import type { DocumentPatch } from '../engine/types.js'

/**
 * E5-METADATA-04：PNG 元数据写回补丁。
 *
 * 只替换现有资产的 `source.data`（保持 assets 引用、图层/蒙版关系与宽高/mime 不变），
 * 因此调用方一次 `applyPatches([patch])` 就是一笔主 History；Undo 直接恢复旧字节。
 */
export type PngMetadataPatchFailureReason = 'unsupported' | 'missing-asset' | 'not-png' | 'unchanged' | 'invalid-data-url'

export interface PngMetadataPatchSuccess {
  readonly applied: true
  readonly patches: readonly DocumentPatch[]
  readonly assetId: string
}

export interface PngMetadataPatchFailure {
  readonly applied: false
  readonly reason: PngMetadataPatchFailureReason
  readonly patches: readonly DocumentPatch[]
}

export type PngMetadataPatchResult = PngMetadataPatchSuccess | PngMetadataPatchFailure

function isPngDataUrl(dataUrl: string): boolean {
  return dataUrl.startsWith('data:image/png;base64,') || dataUrl.startsWith('data:image/png,')
}

export function createPngMetadataPatches(
  document: EditorDocument,
  layerId: string,
  newPngDataUrl: string,
): PngMetadataPatchResult {
  const layer = document.layers[layerId]
  if (!layer || layer.type !== 'image') return { applied: false, reason: 'unsupported', patches: [] }
  const asset = document.assets[layer.assetId]
  if (!asset) return { applied: false, reason: 'missing-asset', patches: [] }
  if (asset.mimeType !== 'image/png') return { applied: false, reason: 'not-png', patches: [] }
  if (!isPngDataUrl(newPngDataUrl)) return { applied: false, reason: 'invalid-data-url', patches: [] }
  if (asset.source.kind === 'data' && asset.source.data === newPngDataUrl) {
    return { applied: false, reason: 'unchanged', patches: [] }
  }
  return {
    applied: true,
    assetId: asset.id,
    patches: [{
      op: 'replace',
      path: ['assets', asset.id, 'source'],
      value: { kind: 'data', data: newPngDataUrl },
    }],
  }
}
