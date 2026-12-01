// 0.3.0-alpha：History 跳转与撤销的原子性守卫（peek -> apply -> take、并发拒绝）。
import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../../src/core/index.js'
import type { CommandContext } from '../../../src/core/commands/types.js'
import { TransactionManager } from '../../../src/core/transaction/transaction-manager.js'
import type { DocumentPatch } from '../../../src/engine/types.js'

function createContext() {
  let document = createEmptyDocument({ id: 'jump-guard', name: 'Test', width: 100, height: 100 })
  const control: { failNext: boolean; gate: Promise<void> | null } = { failNext: false, gate: null }
  const context: CommandContext = {
    getDocument: () => document,
    applyPatches: async (patches) => {
      const gate = control.gate
      if (gate !== null) {
        control.gate = null
        await gate
      }
      if (control.failNext) {
        control.failNext = false
        throw new Error('apply failed')
      }
      for (const patch of patches) {
        const parent = patch.path.slice(0, -1).reduce<any>((value, segment) => value[segment], document)
        const key = patch.path[patch.path.length - 1]!
        if (patch.op === 'remove') delete parent[key]
        else parent[key] = patch.value
      }
    },
  }
  return { context, control, read: () => document }
}

const rename = (name: string): DocumentPatch => ({ op: 'replace', path: ['metadata', 'name'], value: name })

describe('history jump atomicity', () => {
  it('keeps the cursor in place when applying a reverse patch fails', async () => {
    const { context, control, read } = createContext()
    const manager = new TransactionManager(context)
    await manager.run({ kind: 'command', label: 'Rename' }, [rename('A')])

    control.failNext = true
    await expect(manager.undo()).rejects.toThrow('apply failed')

    // 补丁没落地就不能移动游标：否则下一次撤销会拿错补丁套在错版本上。
    expect(read().metadata.name).toBe('A')
    expect(manager.getHistoryState().currentIndex).toBe(0)
    expect(manager.getHistoryState().canUndo).toBe(true)

    await manager.undo()
    expect(read().metadata.name).toBe('Test')
  })

  it('rejects a second jump and any transaction started while a jump is in flight', async () => {
    const { context, control } = createContext()
    const manager = new TransactionManager(context)
    for (const value of ['A', 'B', 'C']) await manager.run({ kind: 'command', label: 'Rename' }, [rename(value)])

    let release: () => void = () => {}
    control.gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const jump = manager.jumpTo(0)

    await expect(manager.jumpTo(1)).rejects.toThrow('while another jump is in progress')
    expect(() => manager.beginTransaction({ kind: 'command', label: 'Rename' })).toThrow(
      'while a history jump is in progress',
    )

    release()
    await jump
    expect(manager.getHistoryState().currentIndex).toBe(0)
  })

  it('rejects single-step undo and redo while a jump is in flight', async () => {
    const { context, control } = createContext()
    const manager = new TransactionManager(context)
    for (const value of ['A', 'B', 'C']) await manager.run({ kind: 'command', label: 'Rename' }, [rename(value)])

    let release: () => void = () => {}
    control.gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const jump = manager.jumpTo(0)

    // 工具栏按钮在倒带期间仍然可点：单步撤销会和 jump 的 peek -> apply -> take 交错，
    // 同一条 entry 被反向应用两次又被弹两次。
    await expect(manager.undo()).rejects.toThrow('Cannot undo while a history jump is in progress')
    await expect(manager.redo()).rejects.toThrow('Cannot redo while a history jump is in progress')

    release()
    await jump
    expect(manager.getHistoryState().currentIndex).toBe(0)
  })

  it('rejects writes and overlapping steps while a single undo is in flight', async () => {
    const { context, control, read } = createContext()
    const manager = new TransactionManager(context)
    for (const value of ['A', 'B']) await manager.run({ kind: 'command', label: 'Rename' }, [rename(value)])

    let release: () => void = () => {}
    control.gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const undo = manager.undo()

    /*
     * 单步撤销也是 peek -> apply(await) -> take：期间放行一次提交或第二次撤销，就会把同一条
     * entry 的反向补丁应用两次。身份检查只能事后发现，那时文档已经改坏，所以必须在入口拒绝。
     */
    await expect(manager.run({ kind: 'command', label: 'Rename' }, [rename('D')])).rejects.toThrow(
      'Cannot start a transaction while an undo is in progress',
    )
    await expect(manager.undo()).rejects.toThrow('Cannot undo while another undo is in progress')
    await expect(manager.redo()).rejects.toThrow('Cannot redo while an undo is in progress')
    await expect(manager.jumpTo(-1)).rejects.toThrow('Cannot jump through history while an undo is in progress')

    release()
    await undo
    // 只有被放行的那一次生效：补丁应用一次、游标退一格。
    expect(read().metadata.name).toBe('A')
    expect(manager.getHistoryState().currentIndex).toBe(0)
  })

  it('rejects undo while an interaction transaction is open', async () => {
    const { context, read } = createContext()
    const manager = new TransactionManager(context)
    await manager.run({ kind: 'command', label: 'Rename' }, [rename('A')])

    manager.beginTransaction({ kind: 'interaction', label: 'Move layer' })
    await expect(manager.undo()).rejects.toThrow('Cannot undo while a transaction is open')
    await expect(manager.redo()).rejects.toThrow('Cannot redo while a transaction is open')

    // 事务照常收尾，历史和文档仍然一致。
    await manager.commitTransaction()
    expect(read().metadata.name).toBe('A')
    expect(manager.getHistoryState().currentIndex).toBe(0)
  })

  it('stops mid-jump on a failed step and keeps the cursor where the patches actually landed', async () => {
    const { context, control, read } = createContext()
    const manager = new TransactionManager(context)
    for (const value of ['A', 'B', 'C']) await manager.run({ kind: 'command', label: 'Rename' }, [rename(value)])

    control.failNext = true
    await expect(manager.jumpTo(-1)).rejects.toThrow('apply failed')

    // 第一步补丁就没落地，游标停在原处，文档仍是 C —— 不假装到了初始状态。
    expect(manager.getHistoryState().currentIndex).toBe(2)
    expect(read().metadata.name).toBe('C')
  })
})