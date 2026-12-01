import type { Command, CommandContext, HistoryState } from './types.js'
import type { DocumentPatch as EngineDocumentPatch } from '../../engine/types.js'
import { TransactionManager } from '../transaction/transaction-manager.js'
import type { TransactionOptions } from '../transaction/types.js'

export class CommandManager {
  private readonly transactions: TransactionManager

  constructor(private readonly context: CommandContext) {
    this.transactions = new TransactionManager(context)
  }

  async execute(
    command: Command,
    patches: readonly EngineDocumentPatch[],
    options: { baseRevision?: number } = {},
  ): Promise<void> {
    await this.transactions.run({
      kind: 'command',
      label: command.label,
      id: command.id,
      baseRevision: options.baseRevision,
    }, patches)
  }

  async executeWorkflow(
    command: Command,
    patches: readonly EngineDocumentPatch[],
    options: {
      kind?: 'workflow' | 'ai-result'
      source?: 'user' | 'editor-agent' | 'system'
      baseRevision?: number
    } = {},
  ): Promise<void> {
    await this.transactions.run({
      kind: options.kind ?? 'workflow',
      source: options.source ?? 'user',
      label: command.label,
      id: command.id,
      baseRevision: options.baseRevision,
    }, patches)
  }

  /** 是否有交互/工作流事务正开着（只读；见 `TransactionManager.hasOpenTransaction`）。 */
  hasOpenTransaction(): boolean {
    return this.transactions.hasOpenTransaction()
  }

  beginInteraction(
    options: Omit<TransactionOptions, 'kind'> & { kind?: 'interaction' | 'workflow' } = { label: 'Edit' },
  ): string {
    return this.transactions.beginTransaction({
      ...options,
      kind: options.kind ?? 'interaction',
    })
  }

  appendPatches(patches: readonly EngineDocumentPatch[]): Promise<void> {
    return this.transactions.appendPatches(patches)
  }

  commitInteraction() {
    return this.transactions.commitTransaction()
  }

  cancelInteraction(): Promise<void> {
    return this.transactions.abortTransaction()
  }

  async undo(): Promise<void> {
    await this.transactions.undo()
  }

  async redo(): Promise<void> {
    await this.transactions.redo()
  }

  /** 只更新文档、不写入 History 的补丁（会话选区资产等）。 */
  async applyTransient(patches: readonly EngineDocumentPatch[]): Promise<void> {
    if (patches.length === 0) return
    await this.context.applyPatches(patches)
  }

  getHistoryState(): HistoryState {
    return this.transactions.getHistoryState()
  }
}
