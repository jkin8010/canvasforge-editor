// 0.2.0-alpha：连续同类操作的 Command Merge（Typing / 连续 Transform / 连续 Brush Stroke）。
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
import { HistoryManager } from '../../../src/core/history/history-manager.js'
import { TransactionManager } from '../../../src/core/transaction/transaction-manager.js'

function clocked(mergeWindowMs?: number) {
  const clock = { value: 1_000 }
  const history = new HistoryManager({
    now: () => clock.value,
    ...(mergeWindowMs === undefined ? {} : { mergeWindowMs }),
  })
  return { clock, history }
}

describe('command merge', () => {
  it('folds same-key commits inside the window into one entry', async () => {
    const { context, read } = createContext()
    const { clock, history } = clocked()
    const manager = new TransactionManager(context, history)

    for (const value of ['a', 'ab', 'abc']) {
      await manager.run({ kind: 'command', label: 'Typing', mergeKey: 'typing:layer-1' }, [replaceName(value)])
      clock.value += 120
    }

    const state = manager.getHistoryState()
    expect(state.entries).toHaveLength(1)
    expect(state.entries[0]?.label).toBe('Typing')
    expect(state.entries[0]?.mergeCount).toBe(3)
    expect(read().metadata.name).toBe('abc')

    // 合并后的 entry 撤销一次就回到合并前：正序重放、逆序撤销必须配对。
    await manager.undo()
    expect(read().metadata.name).toBe('Test')
    expect(manager.getHistoryState().canRedo).toBe(true)
  })

  it('starts a new entry when the window has elapsed', async () => {
    const { context } = createContext()
    const { clock, history } = clocked(800)
    const manager = new TransactionManager(context, history)

    await manager.run({ kind: 'command', label: 'Typing', mergeKey: 'typing:layer-1' }, [replaceName('a')])
    clock.value += 801
    await manager.run({ kind: 'command', label: 'Typing', mergeKey: 'typing:layer-1' }, [replaceName('ab')])

    expect(manager.getHistoryState().entries).toHaveLength(2)
  })

  it('never merges different keys, kinds or sources', async () => {
    const { context } = createContext()
    const { history } = clocked()
    const manager = new TransactionManager(context, history)

    await manager.run({ kind: 'command', label: 'Typing', mergeKey: 'typing:layer-1' }, [replaceName('a')])
    await manager.run({ kind: 'command', label: 'Typing', mergeKey: 'typing:layer-2' }, [replaceName('ab')])
    await manager.run({ kind: 'workflow', label: 'Typing', mergeKey: 'typing:layer-1' }, [replaceName('abc')])
    await manager.run({ kind: 'command', source: 'editor-agent', label: 'Typing', mergeKey: 'typing:layer-1' }, [replaceName('abcd')])

    expect(manager.getHistoryState().entries).toHaveLength(4)
  })

  it('does not merge into an entry from before an undo', async () => {
    const { context, read } = createContext()
    const { history } = clocked()
    const manager = new TransactionManager(context, history)

    await manager.run({ kind: 'command', label: 'Typing', mergeKey: 'typing:layer-1' }, [replaceName('a')])
    await manager.run({ kind: 'command', label: 'Rename', mergeKey: 'rename' }, [replaceName('ab')])
    await manager.undo()
    expect(manager.getHistoryState().canRedo).toBe(true)

    await manager.run({ kind: 'command', label: 'Typing', mergeKey: 'typing:layer-1' }, [replaceName('abc')])

    const state = manager.getHistoryState()
    expect(state.entries).toHaveLength(2)
    expect(state.entries[0]?.mergeCount).toBe(1)
    expect(state.canRedo).toBe(false)
    expect(read().metadata.name).toBe('abc')
  })

  it('does not merge across a revision gap', async () => {
    const { context } = createContext()
    const { history } = clocked()
    const manager = new TransactionManager(context, history)

    await manager.run({ kind: 'command', label: 'Typing', mergeKey: 'typing:layer-1' }, [replaceName('a')])
    // 别的路径（自动保存/协作）推进了 revision：补丁不再线性连续，合并会拼出空洞。
    await context.applyPatches([{ op: 'replace', path: ['metadata', 'revision'], value: 42 }])
    await manager.run({ kind: 'command', label: 'Typing', mergeKey: 'typing:layer-1' }, [replaceName('ab')])

    expect(manager.getHistoryState().entries).toHaveLength(2)
  })

  it('keeps commits without a merge key separate', async () => {
    const { context } = createContext()
    const { history } = clocked()
    const manager = new TransactionManager(context, history)

    await manager.run({ kind: 'command', label: 'Delete layer' }, [replaceName('a')])
    await manager.run({ kind: 'command', label: 'Delete layer' }, [replaceName('ab')])

    expect(manager.getHistoryState().entries).toHaveLength(2)
  })
})

describe('command manager merge wiring', () => {
  it('passes Command.mergeKey into History and lets execute options override it', async () => {
    const { context, read } = createContext()
    const { clock, history } = clocked()
    const manager = new CommandManager(context, { history })

    const typing = (value: string) => ({
      id: 'typing',
      label: 'Typing',
      mergeKey: 'typing:layer-1',
      execute: async () => {},
    })

    await manager.execute(typing('a'), [replaceName('a')])
    clock.value += 100
    await manager.execute(typing('ab'), [replaceName('ab')])

    const merged = manager.getHistoryState()
    expect(merged.entries).toHaveLength(1)
    expect(merged.entries[0]?.mergeCount).toBe(2)

    // 显式 options.mergeKey 覆盖 Command 自带键：不同键不再并入上一条。
    await manager.execute(
      { id: 'typing', label: 'Typing', mergeKey: 'typing:layer-1', execute: async () => {} },
      [replaceName('abc')],
      { mergeKey: 'separate' },
    )

    expect(manager.getHistoryState().entries).toHaveLength(2)
    expect(read().metadata.name).toBe('abc')
  })
})
