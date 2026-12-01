import type { EditorDocument } from '../document/index.js'
import type { CommandContext } from '../commands/types.js'
import type { DocumentPatch } from '../../engine/types.js'
import { HistoryManager } from '../history/history-manager.js'
import type { HistoryTransaction } from '../history/history-types.js'
import type { OpenTransaction, TransactionOptions } from './types.js'

export class TransactionManager {
  private readonly history = new HistoryManager()
  private openTransaction: OpenTransaction | null = null
  private sequence = 0
  private pendingInteractionPatches: DocumentPatch[] | null = null
  private interactionDrain: Promise<void> | null = null

  constructor(private readonly context: CommandContext) {}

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
    this.history.record(committed)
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
      await this.context.applyPatches(transaction.reversePatches)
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

  async undo(): Promise<void> {
    const transaction = this.history.takeUndo()
    if (!transaction) return
    if (transaction.reversePatches.length > 0) {
      await this.context.applyPatches(transaction.reversePatches)
    }
  }

  async redo(): Promise<void> {
    const transaction = this.history.takeRedo()
    if (!transaction) return
    if (transaction.forwardPatches.length > 0) {
      await this.context.applyPatches(transaction.forwardPatches)
    }
  }

  getHistoryState() {
    return this.history.getState()
  }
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
