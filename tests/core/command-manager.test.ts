import { describe, expect, it, vi } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { CommandManager } from '../../src/core/commands/command-manager.js'
import type { Command, CommandContext } from '../../src/core/commands/types.js'
import type { DocumentPatch } from '../../src/engine/types.js'

function createContext(initialDocument = createEmptyDocument({
  id: 'test', name: 'Test', width: 100, height: 100,
})) {
  let document = initialDocument
  const appliedPatches: DocumentPatch[][] = []
  const context: CommandContext = {
    getDocument: () => document,
    applyPatches: vi.fn(async (patches) => {
      appliedPatches.push(patches)
      for (const patch of patches) {
        if (patch.op === 'replace') {
          setPath(document, patch.path, patch.value)
        } else if (patch.op === 'remove') {
          removePath(document, patch.path)
        } else if (patch.op === 'add') {
          setPath(document, patch.path, patch.value)
        }
      }
    }),
  }
  return { context, appliedPatches, getDocument: () => document }
}

function setPath(obj: object, path: readonly (string | number)[], value: unknown): void {
  let current: any = obj
  for (let i = 0; i < path.length - 1; i++) {
    current = current[path[i] as string] as Record<string, unknown>
  }
  current[path[path.length - 1] as string] = value
}

function removePath(obj: object, path: readonly (string | number)[]): void {
  let current: any = obj
  for (let i = 0; i < path.length - 1; i++) {
    current = current[path[i] as string] as Record<string, unknown>
  }
  delete current[path[path.length - 1] as string]
}

const moveCommand: Command = {
  id: 'move-layer',
  label: 'Move Layer',
  execute: async () => {},
}

describe('CommandManager', () => {
  it('executes a command and records it in history', async () => {
    const { context } = createContext()
    const manager = new CommandManager(context)

    const patches: DocumentPatch[] = [{
      op: 'replace',
      path: ['metadata', 'name'],
      value: 'Renamed',
    }]

    await manager.execute(moveCommand, patches)

    expect(context.getDocument().metadata.name).toBe('Renamed')
    const state = manager.getHistoryState()
    expect(state.canUndo).toBe(true)
    expect(state.canRedo).toBe(false)
    expect(state.entries).toHaveLength(1)
    expect(state.entries[0]?.label).toBe('Move Layer')
  })

  it('undoes a command by applying reverse patches', async () => {
    const { context } = createContext()
    const manager = new CommandManager(context)

    await manager.execute(moveCommand, [{
      op: 'replace',
      path: ['metadata', 'name'],
      value: 'Renamed',
    }])

    expect(context.getDocument().metadata.name).toBe('Renamed')

    await manager.undo()

    expect(context.getDocument().metadata.name).toBe('Test')
    const state = manager.getHistoryState()
    expect(state.canUndo).toBe(false)
    expect(state.canRedo).toBe(true)
  })

  it('redoes a previously undone command', async () => {
    const { context } = createContext()
    const manager = new CommandManager(context)

    await manager.execute(moveCommand, [{
      op: 'replace',
      path: ['metadata', 'name'],
      value: 'Renamed',
    }])
    await manager.undo()
    await manager.redo()

    expect(context.getDocument().metadata.name).toBe('Renamed')
    const state = manager.getHistoryState()
    expect(state.canUndo).toBe(true)
    expect(state.canRedo).toBe(false)
  })

  it('clears redo stack when a new command is executed', async () => {
    const { context } = createContext()
    const manager = new CommandManager(context)

    await manager.execute(moveCommand, [{
      op: 'replace', path: ['metadata', 'name'], value: 'First',
    }])
    await manager.undo()
    expect(manager.getHistoryState().canRedo).toBe(true)

    await manager.execute(moveCommand, [{
      op: 'replace', path: ['metadata', 'name'], value: 'Second',
    }])
    expect(manager.getHistoryState().canRedo).toBe(false)
  })

  it('handles no-op undo and redo on empty stacks', async () => {
    const { context } = createContext()
    const manager = new CommandManager(context)

    await manager.undo()
    await manager.redo()

    expect(manager.getHistoryState().canUndo).toBe(false)
    expect(manager.getHistoryState().canRedo).toBe(false)
  })

  it('records multiple commands in order', async () => {
    const { context } = createContext()
    const manager = new CommandManager(context)

    await manager.execute({ ...moveCommand, label: 'Move 1' }, [{
      op: 'replace', path: ['metadata', 'name'], value: 'A',
    }])
    await manager.execute({ ...moveCommand, label: 'Move 2' }, [{
      op: 'replace', path: ['metadata', 'name'], value: 'B',
    }])

    const state = manager.getHistoryState()
    expect(state.entries).toHaveLength(2)
    expect(state.entries[0]?.label).toBe('Move 1')
    expect(state.entries[1]?.label).toBe('Move 2')
    expect(state.currentIndex).toBe(1)
  })
})
