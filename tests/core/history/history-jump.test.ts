// 0.2.0-alpha：History Panel 的跳转语义（jumpToHistory）。
import { createEmptyDocument } from '../../../src/core/index.js'
import type { CommandContext } from '../../../src/core/commands/types.js'

/** 只改 metadata.name 的最小 CommandContext：补丁语义与真实实现同构。 */
function createContext() {
  let document = createEmptyDocument({ id: 'history-test', name: 'Test', width: 100, height: 100 })
  const context: CommandContext = {
    getDocument: () => document,
    applyPatches: async (patches) => {
      for (const patch of patches) {
        const parent = patch.path.slice(0, -1).reduce<any>((value, segment) => value[segment], document)
        const key = patch.path[patch.path.length - 1]!
        if (patch.op === 'remove') delete parent[key]
        else parent[key] = patch.value
      }
    },
  }
  return { context, read: () => document }
}

const replaceName = (value: string) => ({ op: 'replace' as const, path: ['metadata', 'name'], value })

import { describe, expect, it } from 'vitest'

import { CommandManager } from '../../../src/core/commands/command-manager.js'
import type { Command } from '../../../src/core/commands/types.js'
import { HistoryManager } from '../../../src/core/history/history-manager.js'

const rename: Command = { id: 'rename', label: 'Rename', execute: async () => {} }

describe('history jump', () => {
  it('rewinds to the initial state and replays forward again', async () => {
    const { context, read } = createContext()
    const manager = new CommandManager(context)

    await manager.execute(rename, [replaceName('A')])
    await manager.execute(rename, [replaceName('B')])
    expect(manager.getHistoryState().currentIndex).toBe(1)

    await manager.jumpTo(-1)
    expect(read().metadata.name).toBe('Test')
    expect(manager.getHistoryState().canRedo).toBe(true)

    await manager.jumpTo(1)
    expect(read().metadata.name).toBe('B')
    expect(manager.getHistoryState().canRedo).toBe(false)
  })

  it('jumps to a middle entry from either side', async () => {
    const { context, read } = createContext()
    const manager = new CommandManager(context)

    for (const value of ['A', 'B', 'C']) await manager.execute(rename, [replaceName(value)])

    await manager.jumpTo(0)
    expect(read().metadata.name).toBe('A')

    await manager.jumpTo(2)
    expect(read().metadata.name).toBe('C')

    await manager.jumpTo(1)
    expect(read().metadata.name).toBe('B')
    expect(manager.getHistoryState().currentIndex).toBe(1)
  })

  it('treats a merged entry as a single step', async () => {
    const { context, read } = createContext()
    const clock = { value: 1_000 }
    const manager = new CommandManager(context, {
      history: new HistoryManager({ now: () => clock.value }),
    })

    for (const value of ['a', 'ab', 'abc']) {
      await manager.execute({ ...rename, mergeKey: 'typing:layer-1' }, [replaceName(value)])
      clock.value += 100
    }
    expect(manager.getHistoryState().entries).toHaveLength(1)

    await manager.jumpTo(-1)
    expect(read().metadata.name).toBe('Test')
    await manager.jumpTo(0)
    expect(read().metadata.name).toBe('abc')
  })

  it('rejects out-of-range and non-integer indexes instead of clamping', async () => {
    const { context } = createContext()
    const manager = new CommandManager(context)
    await manager.execute(rename, [replaceName('A')])

    await expect(manager.jumpTo(1)).rejects.toThrow(RangeError)
    await expect(manager.jumpTo(-2)).rejects.toThrow(RangeError)
    await expect(manager.jumpTo(0.5)).rejects.toThrow(TypeError)
  })

  it('refuses to jump while a transaction is open', async () => {
    const { context } = createContext()
    const manager = new CommandManager(context)
    await manager.execute(rename, [replaceName('A')])

    manager.beginInteraction({ label: 'Transform' })
    await expect(manager.jumpTo(-1)).rejects.toThrow(/transaction is open/)
    await manager.cancelInteraction()
  })
})
