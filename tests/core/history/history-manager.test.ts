import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../../src/core/index.js'
import { TransactionManager } from '../../../src/core/transaction/transaction-manager.js'
import type { CommandContext } from '../../../src/core/commands/types.js'

function createContext() {
  let document = createEmptyDocument({
    id: 'history-test',
    name: 'Test',
    width: 100,
    height: 100,
  })
  const context: CommandContext = {
    getDocument: () => document,
    applyPatches: async (patches) => {
      for (const patch of patches) {
        const parent = patch.path.slice(0, -1).reduce<any>(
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

describe('HistoryManager', () => {
  it('preserves the linear undo/redo branch semantics', async () => {
    const { context, read } = createContext()
    const manager = new TransactionManager(context)
    const patch = (value: string) => ({
      op: 'replace' as const,
      path: ['metadata', 'name'],
      value,
    })

    await manager.run({ kind: 'command', label: 'First' }, [patch('A')])
    await manager.run({ kind: 'command', label: 'Second' }, [patch('B')])
    await manager.undo()
    await manager.undo()
    expect(read().metadata.name).toBe('Test')
    expect(manager.getHistoryState().canRedo).toBe(true)

    await manager.redo()
    await manager.run({ kind: 'command', label: 'Branch' }, [patch('C')])
    expect(manager.getHistoryState().canRedo).toBe(false)
    expect(read().metadata.name).toBe('C')
  })
})
