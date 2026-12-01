import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../../src/core/index.js'
import {
  addLayerToTree,
  createDeleteLayerPatches,
  createDuplicateLayerPatches,
  createGroupLayerPatches,
  createMaskGroupFromLayerPatches,
  createMoveLayerPatches,
  createMoveLayerIntoGroupPatches,
  createRenameLayerPatches,
  createReorderLayerPatches,
  createUngroupLayerPatches,
  isLayerEffectivelyLocked,
  isLayerEffectivelyVisible,
  moveLayerInTree,
  removeLayerFromTree,
  validateLayerTree,
} from '../../../src/core/document/layer-tree.js'
import type { ShapeLayer } from '../../../src/core/document/types.js'

const layer = (id: string, parentId: string | null = null): ShapeLayer => ({
  id,
  type: 'shape',
  name: id,
  parentId,
  visible: true,
  locked: false,
  opacity: 1,
  blendMode: 'normal',
  size: { width: 10, height: 10 },
  transform: {
    x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0,
    skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
  },
  shape: 'rectangle',
  fill: { kind: 'solid', color: '#fff' },
})

describe('layer tree', () => {
  it('adds, moves and removes layers while preserving parent relationships', () => {
    const document = createEmptyDocument({ id: 'tree', name: 'Tree', width: 100, height: 100 })
    addLayerToTree(document, layer('a'))
    addLayerToTree(document, layer('b'))
    moveLayerInTree(document, 'a', null, 1)
    expect(document.rootLayerIds).toEqual(['b', 'a'])

    removeLayerFromTree(document, 'b')
    expect(document.rootLayerIds).toEqual(['a'])
    expect(validateLayerTree(document)).toEqual([])
  })

  it('rejects cycles and unknown parents', () => {
    const document = createEmptyDocument({ id: 'tree', name: 'Tree', width: 100, height: 100 })
    addLayerToTree(document, layer('a'))
    expect(() => addLayerToTree(document, layer('b', 'missing'))).toThrow(/parent/)
    document.layers.a!.parentId = 'a'
    expect(validateLayerTree(document)).toContain('Layer a cannot parent itself')
  })

  it('creates a reversible patch set for deleting a selected layer subtree', () => {
    const document = createEmptyDocument({ id: 'tree', name: 'Tree', width: 100, height: 100 })
    addLayerToTree(document, layer('a'))
    const patches = createDeleteLayerPatches(document, ['a'])

    expect(patches).toEqual([
      { op: 'replace', path: ['rootLayerIds'], value: [] },
      { op: 'remove', path: ['layers', 'a'] },
    ])
  })

  it('combines multi-selection deletion into one parent-list patch', () => {
    const document = createEmptyDocument({ id: 'tree', name: 'Tree', width: 100, height: 100 })
    addLayerToTree(document, layer('a'))
    addLayerToTree(document, layer('b'))
    addLayerToTree(document, layer('c'))

    expect(createDeleteLayerPatches(document, ['a', 'c'])[0]).toEqual({
      op: 'replace',
      path: ['rootLayerIds'],
      value: ['b'],
    })
  })

  it('creates order patches without changing the canonical document', () => {
    const document = createEmptyDocument({ id: 'tree', name: 'Tree', width: 100, height: 100 })
    addLayerToTree(document, layer('first'))
    addLayerToTree(document, layer('second'))

    expect(createMoveLayerPatches(document, 'second', 'down')).toEqual([{
      op: 'replace', path: ['rootLayerIds'], value: ['second', 'first'],
    }])
    expect(document.rootLayerIds).toEqual(['first', 'second'])
    expect(createMoveLayerPatches(document, 'first', 'down')).toEqual([])
  })

  it('creates a reorder patch when dropping one sibling onto another', () => {
    const document = createEmptyDocument({ id: 'tree', name: 'Tree', width: 100, height: 100 })
    addLayerToTree(document, layer('first'))
    addLayerToTree(document, layer('second'))
    addLayerToTree(document, layer('third'))
    expect(createReorderLayerPatches(document, 'third', 'first')).toEqual([{
      op: 'replace', path: ['rootLayerIds'], value: ['third', 'first', 'second'],
    }])
  })

  it('moves a layer into a group when dropped onto the group row', () => {
    const document = createEmptyDocument({ id: 'tree', name: 'Tree', width: 100, height: 100 })
    addLayerToTree(document, layer('source'))
    addLayerToTree(document, { ...layer('group'), type: 'group', childIds: [] })
    addLayerToTree(document, layer('existing', 'group'))
    if (document.layers.group?.type === 'group') document.layers.group.childIds = ['existing']
    expect(createMoveLayerIntoGroupPatches(document, 'source', 'group')).toEqual([
      { op: 'replace', path: ['rootLayerIds'], value: ['group'] },
      { op: 'replace', path: ['layers', 'source', 'parentId'], value: 'group' },
      { op: 'replace', path: ['layers', 'group', 'childIds'], value: ['existing', 'source'] },
    ])
  })

  it('allows moving a layer back into its former ancestor group but not into a descendant', () => {
    const document = createEmptyDocument({ id: 'tree', name: 'Tree', width: 100, height: 100 })
    addLayerToTree(document, { ...layer('outer'), type: 'group', childIds: [] })
    addLayerToTree(document, { ...layer('inner'), type: 'group', childIds: [] })
    if (document.layers.outer?.type === 'group') document.layers.outer.childIds = ['inner']
    if (document.layers.inner?.type === 'group') document.layers.inner.childIds = ['leaf']
    const innerGroup = document.layers.inner
    if (innerGroup) innerGroup.parentId = 'outer'
    const leaf = layer('leaf', 'inner')
    addLayerToTree(document, leaf)

    // leaf 移回 outer：合法（outer 是祖先，不是后代）
    expect(() => moveLayerInTree(document, 'leaf', 'outer', 0)).not.toThrow()
    // 移到自己的后代 inner 里：非法
    expect(() => moveLayerInTree(document, 'outer', 'inner', 0)).toThrow()
  })

  it('creates a duplicate patch set with a unique name and sibling order', () => {
    const document = createEmptyDocument({ id: 'tree', name: 'Tree', width: 100, height: 100 })
    addLayerToTree(document, layer('first'))
    const result = createDuplicateLayerPatches(document, 'first')

    expect(result.duplicatedLayerId).toBe('first-copy')
    expect(result.patches.at(-1)).toEqual({
      op: 'replace', path: ['rootLayerIds'], value: ['first', 'first-copy'],
    })
    const clonePatch = result.patches.find((patch) => patch.path.join('.') === 'layers.first-copy')
    expect(clonePatch?.op).toBe('add')
    expect(clonePatch && clonePatch.op !== 'remove' ? clonePatch.value : undefined).toMatchObject({
      id: 'first-copy',
      name: 'first copy',
    })
  })

  it('creates a normalized rename patch and ignores blank names', () => {
    const document = createEmptyDocument({ id: 'tree', name: 'Tree', width: 100, height: 100 })
    addLayerToTree(document, layer('first'))

    expect(createRenameLayerPatches(document, 'first', '  Renamed  ')).toEqual([{
      op: 'replace', path: ['layers', 'first', 'name'], value: 'Renamed',
    }])
    expect(createRenameLayerPatches(document, 'first', '   ')).toEqual([])
  })

  it('groups and ungroups sibling layers without changing their order', () => {
    const document = createEmptyDocument({ id: 'tree', name: 'Tree', width: 100, height: 100 })
    addLayerToTree(document, layer('first'))
    addLayerToTree(document, layer('second'))
    addLayerToTree(document, layer('third'))
    document.layers.first!.transform.x = 10
    document.layers.first!.transform.y = 20
    document.layers.second!.transform.x = 40
    document.layers.second!.transform.y = 30

    const grouped = createGroupLayerPatches(document, ['first', 'second'])
    expect(grouped.groupId).toBe('group')
    expect(grouped.patches).toHaveLength(4)
    const groupPatch = grouped.patches.find((patch) => patch.op === 'add')
    expect(groupPatch && groupPatch.op !== 'remove' ? groupPatch.value : undefined).toMatchObject({
      size: { width: 40, height: 20 },
      transform: { x: 5, y: 15 },
    })
    expect(grouped.patches.at(-1)).toEqual({
      op: 'replace', path: ['rootLayerIds'], value: ['group', 'third'],
    })

    const groupedDocument = structuredClone(document)
    for (const patch of grouped.patches) {
      if (patch.op === 'add') {
        if (patch.path[0] === 'layers') groupedDocument.layers[String(patch.path[1])] = patch.value as ShapeLayer
      } else if (patch.op === 'replace' && patch.path[0] === 'rootLayerIds') {
        groupedDocument.rootLayerIds = patch.value as string[]
      }
    }
    groupedDocument.layers.first!.parentId = 'group'
    groupedDocument.layers.second!.parentId = 'group'
    expect(createUngroupLayerPatches(groupedDocument, 'group')).toHaveLength(4)
  })

  it('inherits visibility and lock state from group ancestors', () => {
    const document = createEmptyDocument({ id: 'tree', name: 'Tree', width: 100, height: 100 })
    const group = {
      ...layer('group'),
      type: 'group' as const,
      childIds: ['child'],
      visible: false,
      locked: true,
    }
    document.layers.group = group
    document.layers.child = layer('child', 'group')
    document.rootLayerIds = ['group']

    expect(isLayerEffectivelyVisible(document, 'child')).toBe(false)
    expect(isLayerEffectivelyLocked(document, 'child')).toBe(true)
  })

  it('moves an existing image mask into a dedicated mask group', () => {
    const document = createEmptyDocument({ id: 'mask-group', name: 'Mask group', width: 100, height: 100 })
    const image = {
      ...layer('image'),
      type: 'image' as const,
      assetId: 'image-asset',
      mask: { id: 'mask', assetId: 'mask-asset', inverted: false, enabled: true },
    }
    document.layers.image = image
    document.rootLayerIds = ['image']

    const result = createMaskGroupFromLayerPatches(document, 'image')
    expect(result.error).toBeUndefined()
    expect(result.groupId).toBe('mask-group')
    expect(result.patches).toContainEqual({ op: 'replace', path: ['layers', 'image', 'parentId'], value: 'mask-group' })
    expect(result.patches).toContainEqual({ op: 'remove', path: ['layers', 'image', 'mask'] })
    expect(result.patches.find((patch) => patch.op === 'add' && patch.path[1] === 'mask-group')).toMatchObject({
      value: { type: 'group', childIds: ['image'], mask: { assetId: 'mask-asset' } },
    })
  })
})
