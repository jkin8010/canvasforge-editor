import { describe, expect, it } from 'vitest'
import { createEmptyDocument, type EditorDocument } from '../../src/core/index.js'
import { CommandManager } from '../../src/core/commands/command-manager.js'
import type { CommandContext } from '../../src/core/commands/types.js'
import type { DocumentPatch } from '../../src/engine/types.js'

function createContext(document: EditorDocument): CommandContext {
  return {
    getDocument: () => document,
    applyPatches: async (patches) => applyPatches(document, patches),
  }
}

function applyPatches(document: EditorDocument, patches: readonly DocumentPatch[]): void {
  for (const patch of patches) {
    let current: any = document
    for (let index = 0; index < patch.path.length - 1; index += 1) {
      current = current[patch.path[index] as string | number]
    }
    const key = patch.path[patch.path.length - 1] as string | number
    if (patch.op === 'remove') delete current[key]
    else current[key] = structuredClone(patch.value)
  }
}

function createDocument(id: string): EditorDocument {
  const document = createEmptyDocument({ id, name: id, width: 800, height: 600 })
  document.rootLayerIds = ['layer-a', 'layer-b']
  document.layers = {
    'layer-a': {
      id: 'layer-a', type: 'shape', shape: 'rectangle', name: 'A', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over',
      size: { width: 100, height: 100 },
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
      fill: { kind: 'solid', color: '#f00' },
    },
    'layer-b': {
      id: 'layer-b', type: 'shape', shape: 'ellipse', name: 'B', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over',
      size: { width: 100, height: 100 },
      transform: { x: 120, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
      fill: { kind: 'solid', color: '#0f0' },
    },
  }
  return document
}

describe('PhotoCraft history boundary', () => {
  it('commits one editor workflow as one undoable transaction and replays it', async () => {
    const document = createDocument('workflow')
    const manager = new CommandManager(createContext(document))
    const transactionId = manager.beginInteraction({
      kind: 'workflow',
      source: 'editor-agent',
      label: 'Arrange artwork',
    })

    await manager.appendPatches([
      { op: 'replace', path: ['rootLayerIds'], value: ['layer-b', 'layer-a'] },
      { op: 'replace', path: ['layers', 'layer-a', 'transform', 'x'], value: 48 },
    ])
    const committed = await manager.commitInteraction()

    expect(transactionId).toBe('transaction-1')
    expect(committed?.kind).toBe('workflow')
    expect(manager.getHistoryState().entries.map((entry) => entry.label)).toEqual(['Arrange artwork'])
    expect(document.rootLayerIds).toEqual(['layer-b', 'layer-a'])
    expect(document.layers['layer-a']!.transform.x).toBe(48)

    await manager.undo()
    expect(document.rootLayerIds).toEqual(['layer-a', 'layer-b'])
    expect(document.layers['layer-a']!.transform.x).toBe(0)
    await manager.redo()
    expect(document.rootLayerIds).toEqual(['layer-b', 'layer-a'])
    expect(document.layers['layer-a']!.transform.x).toBe(48)
  })

  it('keeps history isolated when two editor documents use separate managers', async () => {
    const first = createDocument('first')
    const second = createDocument('second')
    const firstManager = new CommandManager(createContext(first))
    const secondManager = new CommandManager(createContext(second))

    await firstManager.execute({ id: 'move', label: 'Move first', execute: async () => undefined }, [
      { op: 'replace', path: ['layers', 'layer-a', 'transform', 'x'], value: 100 },
    ])
    await secondManager.execute({ id: 'move', label: 'Move second', execute: async () => undefined }, [
      { op: 'replace', path: ['layers', 'layer-a', 'transform', 'x'], value: 200 },
    ])

    await firstManager.undo()
    expect(first.layers['layer-a']!.transform.x).toBe(0)
    expect(second.layers['layer-a']!.transform.x).toBe(200)
    expect(secondManager.getHistoryState().canUndo).toBe(true)
  })
})

