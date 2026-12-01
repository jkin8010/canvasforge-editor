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

/**
 * 单条 entry 允许合并到的补丁条数上限。
 *
 * 合并窗口是滚动的（每次合并都刷新 committedAt），一次长按/长笔刷会话可以一直并进同一条
 * entry；而每次合并都要重建整份补丁数组与 affectedLayerIds 的 Set，成本随 entry 增长呈
 * 平方上升。到点另起一条 entry，给单条 entry 的内存与合并成本一个上界。
 */
export const MAX_MERGED_PATCHES = 2000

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
    const mergeWindowMs = options.mergeWindowMs ?? DEFAULT_HISTORY_MERGE_WINDOW_MS
    /*
     * NaN 会静默放宽合并：`elapsed > NaN` 恒为 false，时间窗判断形同不存在，
     * 两次无关操作会被粘成一条。负数则相反，静默关掉所有合并。两者都是配置错误，直接报错。
     */
    if (!Number.isFinite(mergeWindowMs) || mergeWindowMs < 0) {
      throw new RangeError(`mergeWindowMs must be a finite, non-negative number, got ${mergeWindowMs}`)
    }
    this.mergeWindowMs = mergeWindowMs
  }

  record(transaction: HistoryTransaction, options: HistoryRecordOptions = {}): void {
    const mergeKey = options.mergeKey ?? transaction.mergeKey
    // 调用方给了时间就用它：合并窗口与写入时间必须基于同一个时间戳，
    // 否则同一份输入会因「是否发生合并」而得到不同的时间语义。
    // 非有限值（`new Date(x).getTime()` 得到 NaN）会让后续 elapsed 恒为 NaN，
    // 时间窗判断静默失效——退回到时钟，宁可整条 entry 不参与合并。
    const provided = transaction.committedAt
    const at = provided !== undefined && Number.isFinite(provided) ? provided : this.now()
    if (this.tryMerge(transaction, mergeKey, at)) return
    this.undoStack.push({
      ...transaction,
      ...(mergeKey === undefined ? {} : { mergeKey }),
      committedAt: at,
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
    /*
     * 缺 committedRevision 时无法确认线性连续（栈顶的提交版本与本次的 base 恰好相等只说明
     * 起点相同）。猜成栈顶版本会让 entry 记下一个"补丁还没应用前"的版本号，之后整段
     * 连击都会因为版本对不上而静默失去合并能力——所以这里直接不合并。
     */
    if (transaction.committedRevision === undefined) return false
    // 嵌套子事务没有合并语义：合并只会丢掉 children，宁可另起一条 entry。
    if ((top.children?.length ?? 0) > 0 || (transaction.children?.length ?? 0) > 0) return false
    if (top.committedAt === undefined) return false
    const elapsed = at - top.committedAt
    // 负值 = 时钟回拨；不能当成"刚发生"把两次无关提交粘起来。
    if (elapsed < 0 || elapsed > this.mergeWindowMs) return false
    /*
     * 两个方向都要设上界：record 是公开 API，reversePatches 由调用方给，
     * 一条正序补丁展开成多条逆序补丁时，只看 forward 会让数组无界增长。
     */
    if (top.forwardPatches.length + transaction.forwardPatches.length > MAX_MERGED_PATCHES) return false
    if (top.reversePatches.length + transaction.reversePatches.length > MAX_MERGED_PATCHES) return false

    this.undoStack[this.undoStack.length - 1] = {
      ...top,
      // 正序追加、逆序前置：重放 = 旧→新，撤销 = 新→旧。
      forwardPatches: [...top.forwardPatches, ...transaction.forwardPatches],
      reversePatches: [...transaction.reversePatches, ...top.reversePatches],
      committedRevision: transaction.committedRevision,
      affectedLayerIds: [...new Set([...top.affectedLayerIds, ...transaction.affectedLayerIds])],
      committedAt: at,
      mergeCount: (top.mergeCount ?? 1) + (transaction.mergeCount ?? 1),
    }
    return true
  }

  /**
   * 只读栈顶，不移动游标。
   *
   * 为什么需要：撤销/重放要"先应用补丁、成功后才移动游标"，否则补丁应用失败时
   * History 已经前进、文档却停在原地，两者永久失步。先 peek 再 take 让每一步原子。
   */
  peekUndo(): HistoryTransaction | undefined {
    return this.undoStack[this.undoStack.length - 1]
  }

  peekRedo(): HistoryTransaction | undefined {
    return this.redoStack[this.redoStack.length - 1]
  }

  /**
   * 弹出栈顶并推进游标；传了 `expected` 时只在栈顶仍是它才弹。
   *
   * 为什么需要 expected：peek -> applyPatches(await) -> take 之间，栈顶可能被并发 record
   * 改动（新 entry 或合并进被 peek 的那条）。此时盲目 pop 会把游标推过一条从未被反向应用
   * 的 entry，之后的 redo 会重放「从未撤销过」的补丁，文档与 History 永久失步。
   * 对不上时返回 undefined，由调用方决定报错。
   */
  takeUndo(expected?: HistoryTransaction): HistoryTransaction | undefined {
    if (expected !== undefined && this.undoStack[this.undoStack.length - 1] !== expected) return undefined
    const transaction = this.undoStack.pop()
    if (transaction) this.redoStack.push(transaction)
    return transaction
  }

  takeRedo(expected?: HistoryTransaction): HistoryTransaction | undefined {
    if (expected !== undefined && this.redoStack[this.redoStack.length - 1] !== expected) return undefined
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
