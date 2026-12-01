import type { HistoryEntrySummary, HistoryState } from '../commands/types.js'
import type { HistoryTransaction } from './history-types.js'

/**
 * 连续同类操作的合并窗口（毫秒）。
 *
 * 取值依据：Typing / 连续 Transform / 连续 Brush Stroke 的相邻两次提交通常间隔
 * 100–300ms；用户「停手想一下」一般超过 1s。800ms 落在两者之间，既能把连击收进
 * 一条 entry，又不会把两次有意的独立操作粘成一条。
 */
export const DEFAULT_HISTORY_MERGE_WINDOW_MS = 800

export interface HistoryManagerOptions {
  /** 时钟注入点：测试用它模拟「连击」与「隔一会儿再操作」。 */
  now?: () => number
  mergeWindowMs?: number
}

export interface HistoryRecordOptions {
  /** 本次提交的合并键；省略时用 `transaction.mergeKey`。 */
  mergeKey?: string
}

function summarize(transaction: HistoryTransaction): HistoryEntrySummary {
  return {
    label: transaction.label,
    id: transaction.id,
    kind: transaction.kind,
    source: transaction.source,
    affectedLayerIds: transaction.affectedLayerIds,
    mergeCount: transaction.mergeCount ?? 1,
  }
}

export class HistoryManager {
  private readonly undoStack: HistoryTransaction[] = []
  private readonly redoStack: HistoryTransaction[] = []
  private readonly now: () => number
  private readonly mergeWindowMs: number

  constructor(options: HistoryManagerOptions = {}) {
    this.now = options.now ?? (() => Date.now())
    this.mergeWindowMs = options.mergeWindowMs ?? DEFAULT_HISTORY_MERGE_WINDOW_MS
  }

  record(transaction: HistoryTransaction, options: HistoryRecordOptions = {}): void {
    const mergeKey = options.mergeKey ?? transaction.mergeKey
    const at = this.now()
    if (this.tryMerge(transaction, mergeKey, at)) return
    this.undoStack.push({
      ...transaction,
      ...(mergeKey === undefined ? {} : { mergeKey }),
      committedAt: transaction.committedAt ?? at,
      mergeCount: transaction.mergeCount ?? 1,
    })
    this.redoStack.length = 0
  }

  /**
   * 把本次提交并进栈顶 entry，成功返回 true。
   *
   * 四条同时成立才合并，任何一条不成立都另起 entry：
   * 1. 本次带合并键，且与栈顶相同；
   * 2. kind / source 相同（用户操作不并入 Agent 结果）；
   * 3. 线性连续：栈顶的 committedRevision 就是本次的 baseRevision；
   * 4. 在合并窗口内。
   *
   * 另外 redo 栈非空时不合并：那是「撤销后另起分支」，并进被撤销前的 entry
   * 会让这条 entry 的补丁序列出现空洞。
   */
  private tryMerge(
    transaction: HistoryTransaction,
    mergeKey: string | undefined,
    at: number,
  ): boolean {
    if (mergeKey === undefined) return false
    const top = this.undoStack[this.undoStack.length - 1]
    if (!top) return false
    if (this.redoStack.length > 0) return false
    if (top.mergeKey !== mergeKey) return false
    if (top.kind !== transaction.kind || top.source !== transaction.source) return false
    if (top.committedRevision !== transaction.baseRevision) return false
    if (at - (top.committedAt ?? at) > this.mergeWindowMs) return false

    this.undoStack[this.undoStack.length - 1] = {
      ...top,
      // 正序追加、逆序前置：重放 = 旧→新，撤销 = 新→旧。
      forwardPatches: [...top.forwardPatches, ...transaction.forwardPatches],
      reversePatches: [...transaction.reversePatches, ...top.reversePatches],
      committedRevision: transaction.committedRevision ?? top.committedRevision,
      affectedLayerIds: [...new Set([...top.affectedLayerIds, ...transaction.affectedLayerIds])],
      committedAt: at,
      mergeCount: (top.mergeCount ?? 1) + (transaction.mergeCount ?? 1),
    }
    return true
  }

  takeUndo(): HistoryTransaction | undefined {
    const transaction = this.undoStack.pop()
    if (transaction) this.redoStack.push(transaction)
    return transaction
  }

  takeRedo(): HistoryTransaction | undefined {
    const transaction = this.redoStack.pop()
    if (transaction) this.undoStack.push(transaction)
    return transaction
  }

  getState(): HistoryState {
    return {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      // 完整时间线：已撤销的 entry 也留着（currentIndex 之后的都是「已撤销」）。
      // History Panel 要能把它们画成灰色并允许往前跳，抹掉就再也点不回去。
      entries: [...this.undoStack, ...[...this.redoStack].reverse()].map(summarize),
      currentIndex: this.undoStack.length - 1,
    }
  }
}
