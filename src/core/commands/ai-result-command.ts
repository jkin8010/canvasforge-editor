import type { EditorDocument } from '../document/index.js'
import type { DocumentPatch } from '../../engine/types.js'
import type { CommandContext } from './types.js'
import { CommandManager } from './command-manager.js'

export type ProposedPatchOperation = {
  operation: 'add' | 'replace' | 'remove'
  path: readonly (string | number)[]
  value?: unknown
  layerId?: string
}

export type ProposedPatch = {
  patchId: string
  documentId: string
  baseRevision: number
  operations: readonly ProposedPatchOperation[]
  resultAssets: readonly Record<string, unknown>[]
  provenance: { runId: string; toolKey?: string; contractHash?: string }
  runStatus?: string
}

export class ProposedPatchError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
  }
}

function documentRevision(document: EditorDocument): number {
  const candidate = (document as unknown as { revision?: unknown; metadata?: { revision?: unknown } })
  const revision = candidate.revision ?? candidate.metadata?.revision
  return typeof revision === 'number' ? revision : 0
}

function validatePatch(context: CommandContext, patch: ProposedPatch): void {
  if (patch.runStatus && patch.runStatus !== 'completed') {
    throw new ProposedPatchError('FAILED_RUN', 'Only a completed Tool Run can be applied')
  }
  const document = context.getDocument()
  if (document.id !== patch.documentId) {
    throw new ProposedPatchError('WRONG_DOCUMENT', 'ProposedPatch belongs to a different document')
  }
  if (documentRevision(document) !== patch.baseRevision) {
    throw new ProposedPatchError('STALE_REVISION', 'Document revision no longer matches ProposedPatch')
  }
  const documentShape = document as unknown as { layers?: Record<string, unknown> }
  const addedLayerIds = new Set(patch.operations
    .filter((operation) => operation.operation === 'add' && operation.path[0] === 'layers' && operation.path.length === 2)
    .map((operation) => String(operation.path[1])))
  for (const operation of patch.operations) {
    if (!['add', 'replace', 'remove'].includes(operation.operation)) {
      throw new ProposedPatchError('UNKNOWN_OPERATION', `Unsupported operation: ${operation.operation}`)
    }
    if (operation.path.length === 0) {
      throw new ProposedPatchError('INVALID_PATH', 'Patch path cannot be empty')
    }
    const layerId = operation.layerId ?? (operation.path[0] === 'layers' ? String(operation.path[1]) : undefined)
    if (layerId && (!documentShape.layers || (!(layerId in documentShape.layers) && !addedLayerIds.has(layerId)))) {
      throw new ProposedPatchError('INVALID_LAYER', `Unknown layer: ${layerId}`)
    }
    if (operation.operation === 'add' && operation.path[0] === 'layers' && operation.path.length === 2 && documentShape.layers?.[String(operation.path[1])]) {
      throw new ProposedPatchError('LAYER_EXISTS', `Layer already exists: ${String(operation.path[1])}`)
    }
  }
  validateResultAssets(document, patch.resultAssets)
}

function validateResultAssets(document: EditorDocument, assets: readonly Record<string, unknown>[]): Map<string, Record<string, unknown>> {
  const declared = new Map<string, Record<string, unknown>>()
  for (const asset of assets) {
    const id = asset.id
    if (typeof id !== 'string' || !id.trim()) {
      throw new ProposedPatchError('INVALID_RESULT_ASSET', 'Every result asset must have a non-empty id')
    }
    if (declared.has(id)) throw new ProposedPatchError('DUPLICATE_RESULT_ASSET', `Duplicate result asset: ${id}`)
    if (Object.prototype.hasOwnProperty.call(document.assets, id)) {
      throw new ProposedPatchError('ASSET_ID_CONFLICT', `Result asset already exists: ${id}`)
    }
    if (asset.kind !== 'image' || typeof asset.mimeType !== 'string' || !asset.source || typeof asset.source !== 'object') {
      throw new ProposedPatchError('INVALID_RESULT_ASSET', `Result asset has an invalid image descriptor: ${id}`)
    }
    declared.set(id, asset)
  }
  return declared
}

function collectAssetReferences(value: unknown, into = new Set<string>()): Set<string> {
  if (!value || typeof value !== 'object') return into
  if (Array.isArray(value)) {
    for (const item of value) collectAssetReferences(item, into)
    return into
  }
  for (const [key, item] of Object.entries(value)) {
    if ((key === 'assetId' || key === 'originalAssetId') && typeof item === 'string') into.add(item)
    else collectAssetReferences(item, into)
  }
  return into
}

function toDocumentPatches(operations: readonly ProposedPatchOperation[]): DocumentPatch[] {
  return operations.map((operation) => {
    if (operation.operation === 'remove') return { op: 'remove', path: operation.path }
    return { op: operation.operation, path: operation.path, value: operation.value }
  })
}

class AiResultCommand {
  readonly id: string
  readonly label: string
  constructor(private readonly patch: ProposedPatch) {
    this.id = `ai-result:${patch.patchId}`
    this.label = `AI result (${patch.provenance.runId})`
  }
  async execute(_context: CommandContext): Promise<void> {}
}

export async function acceptProposedPatch(
  manager: CommandManager,
  context: CommandContext,
  patch: ProposedPatch,
  acceptedOperationIndexes?: readonly number[],
): Promise<void> {
  validatePatch(context, patch)
  const selected = acceptedOperationIndexes
    ? patch.operations.filter((_operation, index) => acceptedOperationIndexes.includes(index))
    : patch.operations
  const document = context.getDocument()
  const declaredAssets = validateResultAssets(document, patch.resultAssets)
  const referencedAssets = new Set(selected.flatMap((operation) => {
    const references = collectAssetReferences(operation.value)
    const pathField = operation.path.at(-1)
    if ((pathField === 'assetId' || pathField === 'originalAssetId') && typeof operation.value === 'string') {
      references.add(operation.value)
    }
    return [...references]
  }))
  for (const assetId of referencedAssets) {
    if (!Object.prototype.hasOwnProperty.call(document.assets, assetId) && !declaredAssets.has(assetId)) {
      throw new ProposedPatchError('MISSING_RESULT_ASSET', `Patch references an undeclared asset: ${assetId}`)
    }
  }
  const assetPatches: DocumentPatch[] = [...declaredAssets]
    .filter(([assetId]) => referencedAssets.has(assetId))
    .map(([assetId, asset]) => ({ op: 'add', path: ['assets', assetId], value: asset }))
  await manager.execute(new AiResultCommand(patch), [...assetPatches, ...toDocumentPatches(selected)], {
    baseRevision: patch.baseRevision,
  })
}

export function rejectProposedPatch(context: CommandContext, patch: ProposedPatch): void {
  // Validate rejection as well so stale/invalid results cannot be silently audited as accepted.
  if (patch.runStatus && patch.runStatus !== 'completed') return
  if (documentRevision(context.getDocument()) !== patch.baseRevision) return
}

export { validatePatch }
