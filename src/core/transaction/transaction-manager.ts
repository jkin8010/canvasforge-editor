import type { EditorDocument } from '../document/index.js'
import type { CommandContext } from '../commands/types.js'
import type { DocumentPatch } from '../../engine/types.js'
import { HistoryManager } from '../history/history-manager.js'
import type { HistoryTransaction } from '../history/history-types.js'
import type { OpenTransaction, TransactionOptions } from './types.js'

export class TransactionManager {
  private openTransaction: OpenTransaction | null = null
  private sequence = 0
  private pendingInteractionPatches: DocumentPatch[] | null = null
  private interactionDrain: Promise<void> | null = null
  /** 正在进行的 jumpTo；非空时拒绝新的跳转与事务，避免逐条倒带被并发操作打散。 */
  private jumpInFlight: Promise<void> | null = null
  /** 正在进行的单步 undo/redo；非空时拒绝并发的单步、跳转与事务。 */
  private stepInFlight: HistoryOperation | null = null
  /** abortTransaction 的回滚补丁还没落地：此时任何历史操作都会和它抢文档。 */
  private rollbackInFlight = false

  /**
   * @param history 可注入的 History 实例：测试用它控制时钟与合并窗口。
   */
  constructor(
    private readonly context: CommandContext,
    private readonly history: HistoryManager = new HistoryManager(),
  ) {}

  /**
   * 是否有事务正开着（只读查询，无副作用）。
   *
   * 为什么需要：`commitTransaction()`/`abortTransaction()` 在没有事务时抛
   * `No transaction is open`，调用方此前只能靠 `try { … } catch {}` 猜状态，既会吞掉真实失败，
   * 也可能顺手提交**别人的**事务。有了这个只读查询，调用方可以显式判断并明确处理。
   */
  hasOpenTransaction(): boolean {
    return this.openTransaction !== null
  }

  beginTransaction(options: TransactionOptions): string {
    if (this.openTransaction) throw new Error('A transaction is already open')
    if (this.jumpInFlight) throw new Error('Cannot start a transaction while a history jump is in progress')
    if (this.stepInFlight) {
      throw new Error(`Cannot start a transaction while ${OPERATION_NOUNS[this.stepInFlight]} is in progress`)
    }
    if (this.rollbackInFlight) throw new Error('Cannot start a transaction while a transaction rollback is in progress')
    const id = options.id ?? `transaction-${++this.sequence}`
    const baseRevision = readRevision(this.context.getDocument())
    if (options.baseRevision !== undefined && options.baseRevision !== baseRevision) {
      throw new Error('Transaction base revision is stale')
    }
    this.openTransaction = {
      options: {
        ...options,
        id,
        source: options.source ?? 'user',
      },
      baseRevision,
      forwardPatches: [],
      reversePatches: [],
    }
    this.pendingInteractionPatches = null
    this.interactionDrain = null
    return id
  }

  async appendPatches(patches: readonly DocumentPatch[]): Promise<void> {
    const transaction = this.openTransaction
    if (!transaction) throw new Error('No transaction is open')
    if (patches.length === 0) return

    // Pointer events can arrive faster than an engine can project a document.
    // Interaction transforms contain absolute values, so intermediate batches
    // are safe to collapse: only the newest pointer position matters. Workflow
    // transactions retain their original ordered semantics.
    if (transaction.options.kind === 'interaction') {
      this.pendingInteractionPatches = clonePatches(patches)
      if (!this.interactionDrain) {
        this.interactionDrain = this.drainInteractionPatches().finally(() => {
          this.interactionDrain = null
        })
      }
      await this.interactionDrain
      return
    }

    await this.applyPatchesToTransaction(transaction, patches)
  }

  private async drainInteractionPatches(): Promise<void> {
    while (this.pendingInteractionPatches !== null) {
      const patches = this.pendingInteractionPatches
      this.pendingInteractionPatches = null
      const transaction = this.openTransaction
      if (!transaction) throw new Error('No transaction is open')
      await this.applyPatchesToTransaction(transaction, patches)
    }
  }

  private async applyPatchesToTransaction(
    transaction: OpenTransaction,
    patches: readonly DocumentPatch[],
  ): Promise<void> {

    const reverse = computeReversePatches(this.context.getDocument(), patches)
    await this.context.applyPatches(patches)
    transaction.forwardPatches.push(...clonePatches(patches))
    transaction.reversePatches.unshift(...reverse)
  }

  async commitTransaction(): Promise<HistoryTransaction | undefined> {
    const transaction = this.openTransaction
    if (!transaction) throw new Error('No transaction is open')
    if (this.interactionDrain) await this.interactionDrain
    this.openTransaction = null
    this.pendingInteractionPatches = null
    if (transaction.forwardPatches.length === 0) return undefined

    const committed = {
      id: transaction.options.id,
      kind: transaction.options.kind,
      source: transaction.options.source,
      baseRevision: transaction.baseRevision,
      committedRevision: readRevision(this.context.getDocument()),
      label: transaction.options.label,
      forwardPatches: transaction.forwardPatches,
      reversePatches: clonePatches(transaction.reversePatches),
      affectedLayerIds: collectLayerIds(transaction.forwardPatches),
    } satisfies HistoryTransaction
    this.history.record(
      committed,
      transaction.options.mergeKey === undefined
        ? {}
        : { mergeKey: transaction.options.mergeKey },
    )
    return committed
  }

  async abortTransaction(): Promise<void> {
    const transaction = this.openTransaction
    if (!transaction) throw new Error('No transaction is open')
    if (this.interactionDrain) {
      await this.interactionDrain.catch(() => undefined)
    }
    this.openTransaction = null
    this.pendingInteractionPatches = null
    if (transaction.reversePatches.length > 0) {
      /*
       * 回滚补丁落地前不能让历史操作插进来：此时 openTransaction 已经是 null，
       * 只靠它挡不住 jumpTo/undo，回滚会和倒带同时改文档，最后谁也不知道停在哪。
       */
      this.rollbackInFlight = true
      try {
        await this.context.applyPatches(transaction.reversePatches)
      } finally {
        this.rollbackInFlight = false
      }
    }
  }

  async run(options: TransactionOptions, patches: readonly DocumentPatch[]): Promise<HistoryTransaction | undefined> {
    this.beginTransaction(options)
    try {
      await this.appendPatches(patches)
      return await this.commitTransaction()
    } catch (error) {
      await this.abortTransaction()
      throw error
    }
  }

  /**
   * 走一步撤销：先应用反向补丁，成功后才移动 History 游标。
   *
   * 顺序不能反：applyPatches 会 await，中途失败时若游标已经移动，文档和 History 就永久
   * 失步（下一次撤销会拿错补丁套在错版本上）。所以是 peek -> apply -> take。
   *
   * @returns 是否真的走了一步（栈空时为 false）。
   */
  private async applyUndoStep(): Promise<boolean> {
    const transaction = this.history.peekUndo()
    if (!transaction) return false
    if (transaction.reversePatches.length > 0) {
      await this.context.applyPatches(transaction.reversePatches)
    }
    // 补丁是对着 peek 到的那条应用的，栈顶若已被并发改动就不能推游标：
    // 否则推过的是一条从未被反向应用的 entry，文档与 History 永久失步。
    if (!this.history.takeUndo(transaction)) {
      throw new Error('History changed during undo; the entry was not applied to the history stack')
    }
    return true
  }

  private async applyRedoStep(): Promise<boolean> {
    const transaction = this.history.peekRedo()
    if (!transaction) return false
    if (transaction.forwardPatches.length > 0) {
      await this.context.applyPatches(transaction.forwardPatches)
    }
    if (!this.history.takeRedo(transaction)) {
      throw new Error('History changed during redo; the entry was not applied to the history stack')
    }
    return true
  }

  async undo(): Promise<void> {
    if (this.openTransaction) throw new Error('Cannot undo while a transaction is open')
    this.assertNoConcurrentHistoryOperation('undo')
    this.stepInFlight = 'undo'
    try {
      await this.applyUndoStep()
    } finally {
      this.stepInFlight = null
    }
  }

  async redo(): Promise<void> {
    if (this.openTransaction) throw new Error('Cannot redo while a transaction is open')
    this.assertNoConcurrentHistoryOperation('redo')
    this.stepInFlight = 'redo'
    try {
      await this.applyRedoStep()
    } finally {
      this.stepInFlight = null
    }
  }

  /**
   * 单步撤销、重放与跳转共用一把操作锁。
   *
   * 三者都是 peek -> apply(await) -> take：没有互斥时，两次并发会 peek 到同一条 entry、
   * 重复应用同一份补丁，之后再拿身份检查报错也已经把文档改坏了。工具栏按钮、快捷键与
   * History Panel 是三个独立入口，所以互斥必须落在 core，而不是各 UI 各自记状态。
   */
  private assertNoConcurrentHistoryOperation(operation: HistoryOperation): void {
    if (this.rollbackInFlight) {
      throw new Error(`Cannot ${OPERATION_VERBS[operation]} while a transaction rollback is in progress`)
    }
    if (this.stepInFlight !== null) {
      throw new Error(operation === this.stepInFlight
        ? `Cannot ${OPERATION_VERBS[operation]} while another ${OPERATION_VERBS[operation]} is in progress`
        : `Cannot ${OPERATION_VERBS[operation]} while ${OPERATION_NOUNS[this.stepInFlight]} is in progress`)
    }
    if (this.jumpInFlight !== null) {
      throw new Error(operation === 'jump'
        ? 'Cannot jump through history while another jump is in progress'
        : `Cannot ${OPERATION_VERBS[operation]} while a history jump is in progress`)
    }
  }

  /**
   * 跳到 History 里的任意 entry（`-1` = 初始状态）。
   *
   * 为什么需要：History Panel 与 Agent 要求「跳到某一步」，而不是只能按一次 Undo。
   * 语义是**逐条**倒带/重放（与 Photoshop 一致）：中间每一步都真实应用补丁，
   * 任一步失败就停在原地并抛出，不吞错、不假装到达。
   */
  async jumpTo(index: number): Promise<void> {
    if (!Number.isInteger(index)) throw new TypeError('History index must be an integer')
    if (this.openTransaction) throw new Error('Cannot jump through history while a transaction is open')
    this.assertNoConcurrentHistoryOperation('jump')
    const state = this.history.getState()
    if (index < -1 || index >= state.entries.length) {
      throw new RangeError(`History index ${index} is out of range (-1..${state.entries.length - 1})`)
    }

    /*
     * 逐条倒带/重放之间有 await：没有 in-flight 标记时，第二次 jumpTo（History Panel
     * 每点一行就发一次）会和第一次的 take/apply 交错，把两条 entry 弹两次、补丁套错版本。
     * 标记在第一个 await 之前同步落下，因此并发调用必然被拒绝而不是排队。
     * 推后一个微任务再启动：async 函数会同步执行到第一个 await，而 performJump 里的
     * applyPatches 会在首个 await 前同步通知订阅者——那一刻 jumpInFlight 必须已经有值，
     * 否则同步订阅者里的 jumpTo / beginTransaction 能穿过两道守卫。
     */
    const jump = Promise.resolve().then(() => this.performJump(state.currentIndex, index))
    this.jumpInFlight = jump
    try {
      await jump
    } finally {
      this.jumpInFlight = null
    }
  }

  private async performJump(from: number, index: number): Promise<void> {
    let cursor = from
    while (cursor > index) {
      // 栈在 await 之间被并发改动（record 清空 redo 栈等）时必须报错，
      // 不能 break 后当作到达了——调用方会以为文档回到了请求的那一步。
      if (!(await this.applyUndoStep())) {
        throw new Error('History changed during jump; the requested index was not reached')
      }
      cursor -= 1
    }
    while (cursor < index) {
      if (!(await this.applyRedoStep())) {
        throw new Error('History changed during jump; the requested index was not reached')
      }
      cursor += 1
    }
  }

  getHistoryState() {
    return this.history.getState()
  }
}

type HistoryOperation = 'undo' | 'redo' | 'jump'

const OPERATION_VERBS: Readonly<Record<HistoryOperation, string>> = {
  undo: 'undo',
  redo: 'redo',
  jump: 'jump through history',
}

const OPERATION_NOUNS: Readonly<Record<HistoryOperation, string>> = {
  undo: 'an undo',
  redo: 'a redo',
  jump: 'a history jump',
}

function readRevision(document: EditorDocument): number {
  return document.metadata.revision ?? 0
}

function clonePatches(patches: readonly DocumentPatch[]): DocumentPatch[] {
  return patches.map((patch) => structuredClone(patch))
}

function computeReversePatches(
  document: EditorDocument,
  patches: readonly DocumentPatch[],
): DocumentPatch[] {
  const reverse: DocumentPatch[] = []
  for (const patch of patches) {
    const existing = readPath(document, patch.path)
    if (existing === undefined) {
      reverse.push({ op: 'remove', path: patch.path })
    } else {
      reverse.push({ op: 'replace', path: patch.path, value: structuredClone(existing) })
    }
  }
  return reverse.reverse()
}

function readPath(document: EditorDocument, path: readonly (string | number)[]): unknown {
  let current: unknown = document
  for (const segment of path) {
    if (current === null || current === undefined || typeof current !== 'object') return undefined
    current = (current as Record<string | number, unknown>)[segment]
  }
  return current
}

function collectLayerIds(patches: readonly DocumentPatch[]): string[] {
  return [...new Set(patches
    .map((patch) => patch.path[0] === 'layers' ? patch.path[1] : undefined)
    .filter((id): id is string => typeof id === 'string'))]
}
