import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../../src/core/index.js'
import { TransactionManager } from '../../../src/core/transaction/transaction-manager.js'
import type { CommandContext } from '../../../src/core/commands/types.js'
import type { DocumentPatch } from '../../../src/engine/types.js'

function createContext() {
  let document = createEmptyDocument({
    id: 'transaction-test',
    name: 'Test',
    width: 100,
    height: 100,
  })
  const context: CommandContext = {
    getDocument: () => document,
    applyPatches: async (patches) => {
      for (const patch of patches) {
        const parent = patch.path.slice(0, -1).reduce< any >(
          (value, segment) => value[segment],
          document,
        )
        const key = patch.path[patch.path.length - 1]!
        if (patch.op === 'remove') delete parent[key]
        else parent[key] = patch.value
      }
    },
  }
  return { context, read: () => document }
}

const rename = (name: string): DocumentPatch => ({
  op: 'replace',
  path: ['metadata', 'name'],
  value: name,
})

describe('TransactionManager', () => {
  it('commits many interaction updates as one undoable history item', async () => {
    const { context, read } = createContext()
    const manager = new TransactionManager(context)

    manager.beginTransaction({ kind: 'interaction', label: 'Rename' })
    await manager.appendPatches([rename('A')])
    await manager.appendPatches([rename('B')])
    await manager.commitTransaction()

    expect(read().metadata.name).toBe('B')
    // entries 现在是 HistoryEntrySummary（含 id/kind/mergeCount），不只是 label。
    expect(manager.getHistoryState().entries.map((entry) => entry.label)).toEqual(['Rename'])

    await manager.undo()
    expect(read().metadata.name).toBe('Test')
    await manager.redo()
    expect(read().metadata.name).toBe('B')
  })

  it('does not record aborted or empty transactions', async () => {
    const { context } = createContext()
    const manager = new TransactionManager(context)

    manager.beginTransaction({ kind: 'interaction', label: 'No-op' })
    await manager.commitTransaction()
    manager.beginTransaction({ kind: 'interaction', label: 'Cancelled' })
    await manager.appendPatches([rename('Cancelled')])
    await manager.abortTransaction()

    expect(manager.getHistoryState().entries).toEqual([])
  })

  it('collapses concurrent interaction updates to the latest pointer state', async () => {
    const { context, read } = createContext()
    const applied: string[] = []
    const originalApply = context.applyPatches
    context.applyPatches = async (patches) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      await originalApply(patches)
      const patch = patches[0]
      applied.push(String(patch?.op === 'remove' ? undefined : patch?.value))
    }
    const manager = new TransactionManager(context)

    manager.beginTransaction({ kind: 'interaction', label: 'Drag' })
    const first = manager.appendPatches([rename('A')])
    const second = manager.appendPatches([rename('B')])
    const third = manager.appendPatches([rename('C')])
    await Promise.all([first, second, third])
    await manager.commitTransaction()

    expect(read().metadata.name).toBe('C')
    // The first batch may already be in flight; queued pointer states collapse
    // to the latest value instead of replaying every intermediate position.
    expect(applied).toEqual(['A', 'C'])
    await manager.undo()
    expect(read().metadata.name).toBe('Test')
  })

  it('clears redo after a new committed transaction', async () => {
    const { context } = createContext()
    const manager = new TransactionManager(context)

    await manager.run({ kind: 'command', label: 'First' }, [rename('A')])
    await manager.undo()
    expect(manager.getHistoryState().canRedo).toBe(true)

    await manager.run({ kind: 'command', label: 'Second' }, [rename('B')])
    expect(manager.getHistoryState().canRedo).toBe(false)
  })
})
