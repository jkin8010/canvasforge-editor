import type { EditorDocument } from '../../../core/index.js'
import type { DocumentPatch } from '../../../engine/types.js'

/** EDGE-REFINE-02：去色边只替换图层 source asset，绝不写 Mask/Alpha。 */
export function createDecontaminateEdgeResultPatches(
  document: EditorDocument,
  layerId: string,
  assetId: string,
  asset: NonNullable<EditorDocument['assets'][string]>,
): DocumentPatch[] {
  const layer = document.layers[layerId]
  if (!layer || layer.type !== 'image') return []
  return [
    { op: Object.prototype.hasOwnProperty.call(document.assets, assetId) ? 'replace' : 'add', path: ['assets', assetId], value: asset },
    { op: 'replace', path: ['layers', layerId, 'assetId'], value: assetId },
  ]
}

/** 失败/重试状态机的纯判定：只有第一笔 Mask 已保存且目标仍一致时才允许重试第二笔。 */
export function canRetryEdgeDecontaminate(input: {
  readonly maskSaved: boolean
  readonly busy: boolean
  readonly sessionAlive: boolean
  readonly targetMatches: boolean
  readonly capability: boolean
}): boolean {
  return input.maskSaved && !input.busy && input.sessionAlive && input.targetMatches && input.capability
}
