import type { EditorDocument } from '../core/index.js'
import type { DocumentPatch } from '../engine/types.js'

/** E6-APNG-03：APNG Trim 写回补丁（一笔 replace source，保持引用）。 */
export type ApngTrimPatchFailureReason = 'unsupported' | 'missing-asset' | 'not-png' | 'unchanged' | 'invalid-data-url'

export interface ApngTrimPatchSuccess {
  readonly applied: true
  readonly patches: readonly DocumentPatch[]
  readonly assetId: string
}

export interface ApngTrimPatchFailure {
  readonly applied: false
  readonly reason: ApngTrimPatchFailureReason
  readonly patches: readonly DocumentPatch[]
}

export type ApngTrimPatchResult = ApngTrimPatchSuccess | ApngTrimPatchFailure

function isPngDataUrl(dataUrl: string): boolean {
  return dataUrl.startsWith('data:image/png;base64,') || dataUrl.startsWith('data:image/png,')
}

export function createApngTrimPatches(document: EditorDocument, layerId: string, newPngDataUrl: string): ApngTrimPatchResult {
  const layer = document.layers[layerId]
  if (!layer || layer.type !== 'image') return { applied: false, reason: 'unsupported', patches: [] }
  const asset = document.assets[layer.assetId]
  if (!asset) return { applied: false, reason: 'missing-asset', patches: [] }
  if (asset.mimeType !== 'image/png') return { applied: false, reason: 'not-png', patches: [] }
  if (!isPngDataUrl(newPngDataUrl)) return { applied: false, reason: 'invalid-data-url', patches: [] }
  if (asset.source.kind === 'data' && asset.source.data === newPngDataUrl) return { applied: false, reason: 'unchanged', patches: [] }
  return {
    applied: true,
    assetId: asset.id,
    patches: [{ op: 'replace', path: ['assets', asset.id, 'source'], value: { kind: 'data', data: newPngDataUrl } }],
  }
}
