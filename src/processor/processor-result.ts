import type { DocumentAsset, EditorDocument } from '../core/document/index.js'
import type { DocumentPatch } from '../engine/types.js'
import type { AssetResult } from './types.js'

export interface ProcessorResultPatchOptions {
  readonly assetId?: string
  readonly clearLayerMask?: boolean
}

/**
 * Converts a processor result into a portable document update. The result is
 * embedded as a data asset so undo/redo does not depend on a transient WASM
 * buffer or an external URL that may later disappear.
 */
export async function createProcessorResultPatches(
  document: EditorDocument,
  layerId: string,
  result: AssetResult,
  options: ProcessorResultPatchOptions = {},
): Promise<{ assetId: string; patches: readonly DocumentPatch[] }> {
  const layer = document.layers[layerId]
  if (!layer) throw new Error(`Cannot apply processor result to missing layer: ${layerId}`)
  if (layer.type !== 'image') throw new Error(`Processor result requires an image layer: ${layerId}`)

  const assetId = options.assetId ?? `${layerId}:processed:${result.assetId}`
  const asset = {
    id: assetId,
    kind: 'image' as const,
    mimeType: result.mimeType,
    source: { kind: 'data' as const, data: await blobToDataUrl(result.blob, result.mimeType) },
    width: result.width,
    height: result.height,
  }
  const patches: DocumentPatch[] = [
    {
      op: Object.prototype.hasOwnProperty.call(document.assets, assetId) ? 'replace' : 'add',
      path: ['assets', assetId],
      value: asset,
    },
    { op: 'replace', path: ['layers', layerId, 'assetId'], value: assetId },
  ]
  if (options.clearLayerMask && layer.mask) {
    patches.push({ op: 'remove', path: ['layers', layerId, 'mask'] })
  }
  return { assetId, patches }
}

export async function createProcessorAssetPatches(
  assetId: string,
  result: AssetResult,
): Promise<readonly DocumentPatch[]> {
  return [{
    op: 'replace',
    path: ['assets', assetId],
    value: {
      id: assetId,
      kind: 'image' as const,
      mimeType: result.mimeType,
      source: { kind: 'data' as const, data: await blobToDataUrl(result.blob, result.mimeType) },
      width: result.width,
      height: result.height,
    },
  }]
}

export async function createProcessorDocumentAsset(assetId: string, result: AssetResult): Promise<DocumentAsset> {
  return {
    id: assetId,
    kind: 'image',
    mimeType: result.mimeType,
    source: { kind: 'data', data: await blobToDataUrl(result.blob, result.mimeType) },
    width: result.width,
    height: result.height,
  }
}

async function blobToDataUrl(blob: Blob, mimeType: string): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return `data:${mimeType};base64,${btoa(binary)}`
}
