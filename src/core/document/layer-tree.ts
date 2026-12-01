import type { EditorDocument, EditorLayer, GroupLayer } from './types.js'
import type { DocumentPatch } from '../../engine/types.js'

interface LayerBounds {
  left: number
  top: number
  right: number
  bottom: number
}

function getLayerBounds(layer: EditorLayer): LayerBounds {
  const width = Math.abs(layer.size.width * layer.transform.scaleX)
  const height = Math.abs(layer.size.height * layer.transform.scaleY)
  const pivotX = layer.transform.pivot.x
  const pivotY = layer.transform.pivot.y
  const angle = layer.transform.rotation * Math.PI / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const corners = [
    { x: -width * pivotX, y: -height * pivotY },
    { x: width * (1 - pivotX), y: -height * pivotY },
    { x: width * (1 - pivotX), y: height * (1 - pivotY) },
    { x: -width * pivotX, y: height * (1 - pivotY) },
  ].map(({ x, y }) => ({
    x: layer.transform.x + x * cos - y * sin,
    y: layer.transform.y + x * sin + y * cos,
  }))
  return {
    left: Math.min(...corners.map((point) => point.x)),
    top: Math.min(...corners.map((point) => point.y)),
    right: Math.max(...corners.map((point) => point.x)),
    bottom: Math.max(...corners.map((point) => point.y)),
  }
}

export function createMoveLayerPatches(
  document: EditorDocument,
  layerId: string,
  direction: 'up' | 'down',
): DocumentPatch[] {
  const layer = document.layers[layerId]
  if (!layer) return []
  const parent = layer.parentId === null ? undefined : document.layers[layer.parentId]
  const siblings = layer.parentId === null
    ? document.rootLayerIds
    : parent?.type === 'group' ? parent.childIds : []
  const index = siblings.indexOf(layerId)
  // Fabric paints later siblings above earlier siblings. Therefore visual
  // "up" means a larger canonical array index.
  const nextIndex = direction === 'up' ? index + 1 : index - 1
  if (index < 0 || nextIndex < 0 || nextIndex >= siblings.length) return []
  const nextSiblings = [...siblings]
  nextSiblings.splice(index, 1)
  nextSiblings.splice(nextIndex, 0, layerId)
  return [{
    op: 'replace',
    path: layer.parentId === null ? ['rootLayerIds'] : ['layers', layer.parentId, 'childIds'],
    value: nextSiblings,
  }]
}

export function createReorderLayerPatches(
  document: EditorDocument,
  layerId: string,
  targetLayerId: string,
): DocumentPatch[] {
  const layer = document.layers[layerId]
  const target = document.layers[targetLayerId]
  if (!layer || !target || layer.parentId !== target.parentId || layerId === targetLayerId) return []
  const parent = layer.parentId === null ? undefined : document.layers[layer.parentId]
  const siblings = layer.parentId === null
    ? document.rootLayerIds
    : parent?.type === 'group' ? parent.childIds : []
  const withoutSource = siblings.filter((id) => id !== layerId)
  const targetIndex = withoutSource.indexOf(targetLayerId)
  if (targetIndex < 0) return []
  withoutSource.splice(targetIndex, 0, layerId)
  return [{
    op: 'replace',
    path: layer.parentId === null ? ['rootLayerIds'] : ['layers', layer.parentId, 'childIds'],
    value: withoutSource,
  }]
}

export function createMoveLayerIntoGroupPatches(
  document: EditorDocument,
  layerId: string,
  groupId: string,
): DocumentPatch[] {
  const layer = document.layers[layerId]
  const group = document.layers[groupId]
  if (!layer || !group || layerId === groupId || group.type !== 'group') return []
  if (isDescendant(document, groupId, layerId)) return []
  if (layer.parentId === groupId) return []

  const sourceParent = layer.parentId === null ? undefined : document.layers[layer.parentId]
  const sourceSiblings = layer.parentId === null
    ? document.rootLayerIds
    : sourceParent?.type === 'group' ? sourceParent.childIds : []
  if (!sourceSiblings.includes(layerId)) return []

  return [
    {
      op: 'replace',
      path: layer.parentId === null ? ['rootLayerIds'] : ['layers', layer.parentId, 'childIds'],
      value: sourceSiblings.filter((id) => id !== layerId),
    },
    { op: 'replace', path: ['layers', layerId, 'parentId'], value: groupId },
    {
      op: 'replace',
      path: ['layers', groupId, 'childIds'],
      value: [...group.childIds, layerId],
    },
  ]
}

export function createRenameLayerPatches(
  document: EditorDocument,
  layerId: string,
  name: string,
): DocumentPatch[] {
  const layer = document.layers[layerId]
  const nextName = name.trim()
  if (!layer || nextName.length === 0 || nextName === layer.name) return []
  return [{ op: 'replace', path: ['layers', layerId, 'name'], value: nextName }]
}

export function createGroupLayerPatches(
  document: EditorDocument,
  layerIds: readonly string[],
): { patches: DocumentPatch[]; groupId?: string } {
  const selected = [...new Set(layerIds)].filter((id) => Boolean(document.layers[id]))
  if (selected.length === 0) return { patches: [] }
  const layers = selected.map((id) => document.layers[id]!)
  const parentId = layers[0]!.parentId
  if (layers.some((layer) => layer.parentId !== parentId)) return { patches: [] }
  const parent = parentId === null ? undefined : document.layers[parentId]
  const siblings = parentId === null
    ? document.rootLayerIds
    : parent?.type === 'group' ? parent.childIds : []
  const ordered = siblings.filter((id) => selected.includes(id))
  if (ordered.length === 0) return { patches: [] }
  const layerBounds = ordered.map((id) => getLayerBounds(document.layers[id]!))
  const bounds = layerBounds.slice(1).reduce<LayerBounds>((accumulator, current) => ({
      left: Math.min(accumulator.left, current.left),
      top: Math.min(accumulator.top, current.top),
      right: Math.max(accumulator.right, current.right),
      bottom: Math.max(accumulator.bottom, current.bottom),
    }), layerBounds[0]!)
  const groupId = allocateLayerId(document, 'group')
  const group: GroupLayer = {
    id: groupId,
    type: 'group',
    name: 'Group',
    parentId,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    size: { width: bounds.right - bounds.left, height: bounds.bottom - bounds.top },
    transform: {
      x: bounds.left, y: bounds.top, scaleX: 1, scaleY: 1, rotation: 0,
      skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0, y: 0 },
    },
    childIds: ordered,
  }
  const firstIndex = siblings.indexOf(ordered[0]!)
  const nextSiblings = siblings.filter((id) => !selected.includes(id))
  nextSiblings.splice(firstIndex, 0, groupId)
  const patches: DocumentPatch[] = [
    { op: 'add', path: ['layers', groupId], value: group },
    ...ordered.map((id) => ({
      op: 'replace' as const,
      path: ['layers', id, 'parentId'],
      value: groupId,
    })),
    {
      op: 'replace' as const,
      path: parentId === null ? ['rootLayerIds'] : ['layers', parentId, 'childIds'],
      value: nextSiblings,
    },
  ]
  return { patches, groupId }
}

/** Moves an existing image-layer mask to a dedicated Mask Group container. */
export function createMaskGroupFromLayerPatches(
  document: EditorDocument,
  layerId: string,
): { patches: DocumentPatch[]; groupId?: string; error?: string } {
  const layer = document.layers[layerId]
  if (!layer || layer.type !== 'image') return { patches: [], error: 'Mask groups require an image layer' }
  if (!layer.mask) return { patches: [], error: 'Layer does not have a mask' }
  const parentId = layer.parentId
  const parent = parentId === null ? undefined : document.layers[parentId]
  const siblings = parentId === null ? document.rootLayerIds : parent?.type === 'group' ? parent.childIds : []
  const index = siblings.indexOf(layerId)
  if (index < 0) return { patches: [], error: 'Layer is not attached to the layer tree' }
  const groupId = allocateLayerId(document, 'mask-group')
  const group: GroupLayer = {
    id: groupId,
    type: 'group',
    name: 'Mask: ' + layer.name,
    parentId,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    size: { ...layer.size },
    transform: { ...layer.transform, pivot: { ...layer.transform.pivot } },
    mask: layer.mask,
    childIds: [layerId],
  }
  const nextSiblings = [...siblings]
  nextSiblings.splice(index, 1, groupId)
  return {
    groupId,
    patches: [
      { op: 'add', path: ['layers', groupId], value: group },
      { op: 'replace', path: ['layers', layerId, 'parentId'], value: groupId },
      { op: 'remove', path: ['layers', layerId, 'mask'] },
      { op: 'replace', path: parentId === null ? ['rootLayerIds'] : ['layers', parentId, 'childIds'], value: nextSiblings },
    ],
  }
}

export function createUngroupLayerPatches(
  document: EditorDocument,
  groupId: string,
): DocumentPatch[] {
  const group = document.layers[groupId]
  if (!group || group.type !== 'group') return []
  const parentId = group.parentId
  const parent = parentId === null ? undefined : document.layers[parentId]
  const siblings = parentId === null
    ? document.rootLayerIds
    : parent?.type === 'group' ? parent.childIds : []
  const groupIndex = siblings.indexOf(groupId)
  if (groupIndex < 0) return []
  const nextSiblings = [...siblings]
  nextSiblings.splice(groupIndex, 1, ...group.childIds)
  return [
    ...group.childIds.map((id) => ({
      op: 'replace' as const,
      path: ['layers', id, 'parentId'],
      value: parentId,
    })),
    { op: 'replace', path: parentId === null ? ['rootLayerIds'] : ['layers', parentId, 'childIds'], value: nextSiblings },
    { op: 'remove', path: ['layers', groupId] },
  ]
}

export function createDuplicateLayerPatches(
  document: EditorDocument,
  layerId: string,
): { patches: DocumentPatch[]; duplicatedLayerId?: string } {
  const source = document.layers[layerId]
  if (!source) return { patches: [] }

  const idMap = new Map<string, string>()
  const clonedLayers: EditorLayer[] = []
  const allocateId = (originalId: string): string => {
    let candidate = `${originalId}-copy`
    let suffix = 2
    while (document.layers[candidate] || [...idMap.values()].includes(candidate)) {
      candidate = `${originalId}-copy-${suffix++}`
    }
    idMap.set(originalId, candidate)
    return candidate
  }

  const clone = (originalId: string, parentId: string | null): EditorLayer => {
    const original = document.layers[originalId]
    if (!original) throw new Error(`Unknown layer: ${originalId}`)
    const nextId = allocateId(original.id)
    const next = structuredClone(original) as EditorLayer
    next.id = nextId
    next.parentId = parentId
    next.name = `${original.name} copy`
    if (next.type === 'group') {
      next.childIds = next.childIds.map((childId) => {
        const child = clone(childId, nextId)
        return child.id
      })
    }
    clonedLayers.push(next)
    return next
  }

  const parentId = source.parentId
  const duplicate = clone(layerId, parentId)
  const parent = parentId === null ? undefined : document.layers[parentId]
  const siblings = parentId === null
    ? document.rootLayerIds
    : parent?.type === 'group' ? parent.childIds : []
  const sourceIndex = siblings.indexOf(layerId)
  if (sourceIndex < 0) return { patches: [] }

  const patches: DocumentPatch[] = []
  for (const clonedLayer of clonedLayers) {
    patches.push({ op: 'add', path: ['layers', clonedLayer.id], value: clonedLayer })
  }
  const nextSiblings = [...siblings]
  nextSiblings.splice(sourceIndex + 1, 0, duplicate.id)
  patches.push({
    op: 'replace',
    path: parentId === null ? ['rootLayerIds'] : ['layers', parentId, 'childIds'],
    value: nextSiblings,
  })
  return { patches, duplicatedLayerId: duplicate.id }
}

export function createDeleteLayerPatches(
  document: EditorDocument,
  layerIds: readonly string[],
): DocumentPatch[] {
  const selected = new Set(layerIds.filter((id) => document.layers[id]))
  const topLevel = [...selected].filter((id) => {
    let parentId = document.layers[id]?.parentId ?? null
    while (parentId !== null) {
      if (selected.has(parentId)) return false
      parentId = document.layers[parentId]?.parentId ?? null
    }
    return true
  })
  const patches: DocumentPatch[] = []
  const removed = new Set<string>()
  const topLevelByParent = new Map<string | null, string[]>()
  for (const id of topLevel) {
    const layer = document.layers[id]!
    const siblings = topLevelByParent.get(layer.parentId) ?? []
    siblings.push(id)
    topLevelByParent.set(layer.parentId, siblings)
    collectSubtreeIds(document, id, removed)
  }
  for (const [parentId, ids] of topLevelByParent) {
    const parent = parentId === null ? undefined : document.layers[parentId]
    const siblingIds = parentId === null
      ? document.rootLayerIds
      : parent?.type === 'group' ? parent.childIds : []
    patches.push({
      op: 'replace',
      path: parentId === null
        ? ['rootLayerIds']
        : ['layers', parentId, 'childIds'],
      value: siblingIds.filter((siblingId) => !ids.includes(siblingId)),
    })
  }
  for (const id of removed) patches.push({ op: 'remove', path: ['layers', id] })
  return patches
}

export function addLayerToTree(
  document: EditorDocument,
  layer: EditorLayer,
  index?: number,
): void {
  if (document.layers[layer.id]) throw new Error(`Layer already exists: ${layer.id}`)
  if (layer.parentId !== null) {
    const parent = document.layers[layer.parentId]
    if (!parent || parent.type !== 'group') throw new Error(`Unknown group parent: ${layer.parentId}`)
    parent.childIds.splice(normalizeIndex(index, parent.childIds.length), 0, layer.id)
  } else {
    document.rootLayerIds.splice(normalizeIndex(index, document.rootLayerIds.length), 0, layer.id)
  }
  document.layers[layer.id] = layer
}

export function moveLayerInTree(
  document: EditorDocument,
  layerId: string,
  parentId: string | null,
  index?: number,
): void {
  const layer = document.layers[layerId]
  if (!layer) throw new Error(`Unknown layer: ${layerId}`)
  if (parentId === layerId || (parentId !== null && isDescendant(document, layerId, parentId))) {
    throw new Error('Cannot move a layer into itself or its descendant')
  }
  detachFromParent(document, layer)
  layer.parentId = parentId
  if (parentId === null) {
    document.rootLayerIds.splice(normalizeIndex(index, document.rootLayerIds.length), 0, layerId)
    return
  }
  const parent = document.layers[parentId]
  if (!parent || parent.type !== 'group') throw new Error(`Unknown group parent: ${parentId}`)
  parent.childIds.splice(normalizeIndex(index, parent.childIds.length), 0, layerId)
}

export function removeLayerFromTree(document: EditorDocument, layerId: string): void {
  const layer = document.layers[layerId]
  if (!layer) return
  const ids = layer.type === 'group' ? [...layer.childIds] : []
  for (const childId of ids) removeLayerFromTree(document, childId)
  detachFromParent(document, layer)
  delete document.layers[layerId]
}

export function validateLayerTree(document: EditorDocument): string[] {
  const errors: string[] = []
  const seen = new Set<string>()
  const visit = (layerId: string, parentId: string | null): void => {
    const layer = document.layers[layerId]
    if (!layer) {
      errors.push(`Unknown layer reference: ${layerId}`)
      return
    }
    if (seen.has(layerId)) {
      errors.push(`Layer ${layerId} is referenced more than once`)
      return
    }
    seen.add(layerId)
    if (layer.parentId !== parentId) errors.push(`Layer ${layerId} has inconsistent parent`)
    if (layer.parentId === layer.id) errors.push(`Layer ${layerId} cannot parent itself`)
    if (layer.type === 'group') {
      for (const childId of layer.childIds) visit(childId, layer.id)
    }
  }
  for (const rootId of document.rootLayerIds) visit(rootId, null)
  for (const layer of Object.values(document.layers)) {
    if (!seen.has(layer.id)) errors.push(`Layer ${layer.id} is unreachable`)
  }
  return errors
}

export function isLayerEffectivelyVisible(document: EditorDocument, layerId: string): boolean {
  return readAncestorState(document, layerId, 'visible')
}

export function isLayerEffectivelyLocked(document: EditorDocument, layerId: string): boolean {
  return readAncestorState(document, layerId, 'locked')
}

function readAncestorState(
  document: EditorDocument,
  layerId: string,
  field: 'visible' | 'locked',
): boolean {
  let current = document.layers[layerId]
  while (current) {
    if (field === 'visible' ? !current.visible : current.locked) return field === 'locked'
    current = current.parentId === null ? undefined : document.layers[current.parentId]
  }
  return field === 'visible'
}

function detachFromParent(document: EditorDocument, layer: EditorLayer): void {
  const siblings = layer.parentId === null
    ? document.rootLayerIds
    : (document.layers[layer.parentId]?.type === 'group'
      ? (document.layers[layer.parentId] as GroupLayer).childIds
      : undefined)
  const index = siblings?.indexOf(layer.id) ?? -1
  if (index >= 0) siblings!.splice(index, 1)
}

function isDescendant(document: EditorDocument, possibleParentId: string | null, layerId: string): boolean {
  if (!possibleParentId) return false
  const parent = document.layers[possibleParentId]
  if (!parent || parent.type !== 'group') return false
  if (parent.childIds.includes(layerId)) return true
  return parent.childIds.some((childId) => isDescendant(document, childId, layerId))
}

function normalizeIndex(index: number | undefined, length: number): number {
  if (index === undefined) return length
  return Math.max(0, Math.min(length, Math.trunc(index)))
}

function collectSubtreeIds(document: EditorDocument, layerId: string, output: Set<string>): void {
  if (output.has(layerId)) return
  output.add(layerId)
  const layer = document.layers[layerId]
  if (layer?.type === 'group') {
    for (const childId of layer.childIds) collectSubtreeIds(document, childId, output)
  }
}

function allocateLayerId(document: EditorDocument, base: string): string {
  let id = base
  let suffix = 2
  while (document.layers[id]) id = `${base}-${suffix++}`
  return id
}
