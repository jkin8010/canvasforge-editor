import type { EditorDocument } from '../../core/index.js'
import type { PhotoCraftDocumentProjection, PhotoCraftJsonValue } from './photocraft-types.js'

/**
 * Creates a detached JSON projection for the runtime boundary.
 *
 * The projection intentionally keeps canvasforge's stable layer ids, ordering,
 * transforms and mask references. It does not carry class instances,
 * Fabric objects, Rust handles, or a reference to the canonical document.
 */
export function projectPhotoCraftDocument(document: EditorDocument): PhotoCraftDocumentProjection {
  return cloneJson(document) as unknown as PhotoCraftDocumentProjection
}

function cloneJson(value: unknown): PhotoCraftJsonValue {
  if (value === null) return null
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  if (Array.isArray(value)) return value.map((item) => cloneJson(item))
  if (typeof value === 'object') {
    const output: Record<string, PhotoCraftJsonValue> = {}
    for (const [key, item] of Object.entries(value)) output[key] = cloneJson(item)
    return output
  }
  throw new TypeError(`PhotoCraft document contains unsupported value: ${typeof value}`)
}
