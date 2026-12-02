/** CLIP-DND-02：clipping 拖拽/按钮的纯 patch 契约。 */
import type { EditorDocument, EditorLayer } from '../../core/index.js'
import type { DocumentPatch } from '../../engine/types.js'
import { findClippingBaseBelow, resolveClippingBase } from '../../core/layers/clipping.js'

export type ClippingPatchError =
  | 'CLIPPING_LAYER_MISSING'
  | 'CLIPPING_BASE_MISSING'
  | 'CLIPPING_BASE_SELF'
  | 'CLIPPING_CYCLE'
  | 'CLIPPING_BASE_ANCESTOR'
  | 'CLIPPING_BASE_NOT_FOUND'

export interface ClippingPatchResult {
  readonly patches: readonly DocumentPatch[]
  readonly error?: ClippingPatchError
  readonly baseLayerId?: string
}

/** clipped/base 允许 image/shape/text/group；拒绝不存在/自身/循环/祖先-后代。 */
export function validateClippingBase(document: EditorDocument, clippedLayerId: string, baseLayerId: string): ClippingPatchError | undefined {
  const clipped = document.layers[clippedLayerId]
  if (!clipped) return 'CLIPPING_LAYER_MISSING'
  const base = document.layers[baseLayerId]
  if (!base) return 'CLIPPING_BASE_MISSING'
  if (base.id === clipped.id) return 'CLIPPING_BASE_SELF'
  const isAncestor = (ancestorId: string, layerId: string): boolean => {
    let current: EditorLayer | undefined = document.layers[layerId]
    const seen = new Set<string>()
    while (current?.parentId) {
      if (seen.has(current.parentId)) return false
      seen.add(current.parentId)
      if (current.parentId === ancestorId) return true
      current = document.layers[current.parentId]
    }
    return false
  }
  if (isAncestor(base.id, clipped.id) || isAncestor(clipped.id, base.id)) return 'CLIPPING_BASE_ANCESTOR'
  const seen = new Set<string>([clipped.id])
  let cursor: EditorLayer | undefined = base
  while (cursor) {
    if (seen.has(cursor.id)) return 'CLIPPING_CYCLE'
    seen.add(cursor.id)
    if (!cursor.clipping?.enabled) break
    const nextId: string | undefined = cursor.clipping.baseLayerId
    cursor = nextId ? document.layers[nextId] : undefined
    if (!nextId) break
  }
  return undefined
}

export function createClippingPatches(document: EditorDocument, clippedLayerId: string, baseLayerId: string): ClippingPatchResult {
  const error = validateClippingBase(document, clippedLayerId, baseLayerId)
  if (error) return { patches: [], error }
  const layer = document.layers[clippedLayerId]
  if (!layer) return { patches: [], error: 'CLIPPING_LAYER_MISSING' }
  const path = ['layers', clippedLayerId, 'clipping'] as const
  return {
    baseLayerId,
    patches: [{
      op: layer.clipping ? 'replace' : 'add',
      path: [...path],
      value: { enabled: true, baseLayerId },
    }],
  }
}

export function createUnclipPatches(document: EditorDocument, layerId: string): readonly DocumentPatch[] {
  const layer = document.layers[layerId]
  if (!layer?.clipping) return []
  return [{ op: 'remove', path: ['layers', layerId, 'clipping'] }]
}

/** Masks 面板 toggle 开：取同父级/根顺序中最近下方可见的 image/shape/text/group。 */
export function resolveToggleClippingBase(document: EditorDocument, layerId: string): { baseLayerId?: string; error?: ClippingPatchError } {
  const layer = document.layers[layerId]
  if (!layer) return { error: 'CLIPPING_LAYER_MISSING' }
  const baseLayerId = findClippingBaseBelow(document, layerId)
  if (!baseLayerId) return { error: 'CLIPPING_BASE_NOT_FOUND' }
  const error = validateClippingBase(document, layerId, baseLayerId)
  return error ? { error } : { baseLayerId }
}

export function createToggleClippingPatches(document: EditorDocument, layerId: string): ClippingPatchResult {
  const layer = document.layers[layerId]
  if (!layer) return { patches: [], error: 'CLIPPING_LAYER_MISSING' }
  if (layer.clipping?.enabled) return { patches: createUnclipPatches(document, layerId) }
  const resolved = resolveToggleClippingBase(document, layerId)
  if (resolved.error || !resolved.baseLayerId) return { patches: [], error: resolved.error ?? 'CLIPPING_BASE_NOT_FOUND' }
  return createClippingPatches(document, layerId, resolved.baseLayerId)
}

/** 已裁剪层当前 base（可能失效）；仅用于 UI 展示/诊断。 */
export function clippingBaseOf(document: EditorDocument, layerId: string): string | undefined {
  const resolution = resolveClippingBase(document, layerId)
  return resolution.enabled ? resolution.baseLayerId : undefined
}
