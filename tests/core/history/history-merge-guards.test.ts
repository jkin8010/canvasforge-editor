// 0.3.0-alpha：合并窗口的守卫（时间戳一致性 / 缺 committedRevision / children / 时钟回拨 / 补丁上限）。
import { describe, expect, it } from 'vitest'

import { HistoryManager, MAX_MERGED_PATCHES } from '../../../src/core/history/history-manager.js'
import type { HistoryTransaction } from '../../../src/core/history/history-types.js'
import type { DocumentPatch } from '../../../src/engine/types.js'

const patch = (value: string): DocumentPatch => ({ op: 'replace', path: ['metadata', 'name'], value })

function transaction(overrides: Partial<HistoryTransaction> = {}): HistoryTransaction {
  return {
    id: 'transaction-1',
    kind: 'command',
    source: 'user',
    baseRevision: 0,
    committedRevision: 1,
    label: 'Typing',
    forwardPatches: [patch('a')],
    reversePatches: [patch('Test')],
    affectedLayerIds: [],
    mergeKey: 'typing',
    ...overrides,
  }
}

function clocked() {
  const clock = { value: 1_000 }
  const history = new HistoryManager({ now: () => clock.value })
  return { clock, history }
}

describe('history merge guards', () => {
  it('rejects a merge window that cannot gate merging', () => {
    // NaN 让 `elapsed > window` 恒为 false：时间窗静默失效，两次无关操作被粘成一条。
    expect(() => new HistoryManager({ mergeWindowMs: Number.NaN })).toThrow(
      'mergeWindowMs must be a finite, non-negative number, got NaN',
    )
    expect(() => new HistoryManager({ mergeWindowMs: -1 })).toThrow(RangeError)
    expect(() => new HistoryManager({ mergeWindowMs: Number.POSITIVE_INFINITY })).toThrow(RangeError)
  })

  it('falls back to the clock when the transaction timestamp is not finite', () => {
    const { clock, history } = clocked()
    clock.value = 1_000
    history.record(transaction({ committedAt: Number.NaN }))
    expect(history.peekUndo()?.committedAt).toBe(1_000)

    // 退化之后时间窗仍然要能正常工作：第二次提交按真实时间差合并。
    history.record(transaction({ id: 'transaction-2', baseRevision: 1, committedRevision: 2, committedAt: 1_100 }))
    expect(history.getState().entries).toHaveLength(1)
    expect(history.peekUndo()?.mergeCount).toBe(2)
  })
  it('uses the transaction timestamp for both the merge window and the entry', () => {
    const { clock, history } = clocked()
    history.record(transaction({ committedAt: 5_000 }))
    // 入栈时间取事务自带时间戳，而不是时钟：同一份输入不能因是否合并得到两种时间语义。
    expect(history.peekUndo()?.committedAt).toBe(5_000)

    history.record(transaction({ id: 'transaction-2', baseRevision: 1, committedRevision: 2, committedAt: 5_400 }))
    expect(history.getState().entries).toHaveLength(1)
    expect(history.peekUndo()?.mergeCount).toBe(2)
    expect(history.peekUndo()?.committedAt).toBe(5_400)

    // 没有 committedAt 时退回时钟，且入栈与合并看到的是同一个值。
    clock.value = 9_000
    history.record(transaction({ id: 'transaction-3', baseRevision: 2, committedRevision: 3, mergeKey: undefined }))
    expect(history.peekUndo()?.committedAt).toBe(9_000)
  })

  it('does not merge a commit that cannot prove linear continuity', () => {
    const { history } = clocked()
    history.record(transaction({ committedAt: 1_000 }))
    history.record(transaction({ id: 'transaction-2', baseRevision: 1, committedRevision: undefined, committedAt: 1_100 }))

    expect(history.getState().entries).toHaveLength(2)
  })

  it('does not merge transactions that carry nested children', () => {
    const { history } = clocked()
    history.record(transaction({
      committedAt: 1_000,
      children: [transaction({ id: 'child-1', baseRevision: 0, committedRevision: 1 })],
    }))
    history.record(transaction({ id: 'transaction-2', baseRevision: 1, committedRevision: 2, committedAt: 1_100 }))
    expect(history.getState().entries).toHaveLength(2)
  })

  it('does not merge when the clock moved backwards', () => {
    const { history } = clocked()
    history.record(transaction({ committedAt: 5_000 }))
    history.record(transaction({ id: 'transaction-2', baseRevision: 1, committedRevision: 2, committedAt: 4_000 }))

    expect(history.getState().entries).toHaveLength(2)
  })

  it('starts a new entry once the merged patch count would exceed the cap', () => {
    const { history } = clocked()
    const many = (count: number, value: string): DocumentPatch[] =>
      Array.from({ length: count }, () => patch(value))

    history.record(transaction({ forwardPatches: many(MAX_MERGED_PATCHES - 1, 'a'), committedAt: 1_000 }))
    history.record(transaction({ id: 'transaction-2', baseRevision: 1, committedRevision: 2, forwardPatches: many(2, 'b'), committedAt: 1_050 }))

    expect(history.getState().entries).toHaveLength(2)
  })

  it('peek does not move the cursor; take does', () => {
    const { history } = clocked()
    history.record(transaction({ committedAt: 1_000 }))

    expect(history.peekUndo()?.id).toBe('transaction-1')
    expect(history.peekRedo()).toBeUndefined()
    expect(history.getState().canUndo).toBe(true)
    expect(history.getState().currentIndex).toBe(0)

    history.takeUndo()
    expect(history.getState().currentIndex).toBe(-1)
    expect(history.peekRedo()?.id).toBe('transaction-1')
  })
})