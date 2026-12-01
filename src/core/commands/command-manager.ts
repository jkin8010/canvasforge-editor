import type { Command, CommandContext, HistoryState } from './types.js'
import type { DocumentPatch as EngineDocumentPatch } from '../../engine/types.js'
import type { HistoryManager } from '../history/history-manager.js'
import { TransactionManager } from '../transaction/transaction-manager.js'
import type { TransactionOptions } from '../transaction/types.js'

export class CommandManager {
  private readonly transactions: TransactionManager

  /**
   * @param options.history 可注入的 History 实例（测试用它控制时钟与合并窗口）。
   */
  constructor(
    private readonly context: CommandContext,
    options: { history?: HistoryManager } = {},
  ) {
    this.transactions = new TransactionManager(context, options.history)
  }

  async execute(
    command: Command,
    patches: readonly EngineDocumentPatch[],
    options: { baseRevision?: number; mergeKey?: string } = {},
  ): Promise<void> {
    const mergeKey = options.mergeKey ?? command.mergeKey
    await this.transactions.run({
      kind: 'command',
      label: command.label,
      id: command.id,
      baseRevision: options.baseRevision,
      ...(mergeKey === undefined ? {} : { mergeKey }),
    }, patches)
  }

  async executeWorkflow(
    command: Command,
    patches: readonly EngineDocumentPatch[],
    options: {
      kind?: 'workflow' | 'ai-result'
      source?: 'user' | 'editor-agent' | 'system'
      baseRevision?: number
      mergeKey?: string
    } = {},
  ): Promise<void> {
    const mergeKey = options.mergeKey ?? command.mergeKey
    await this.transactions.run({
      kind: options.kind ?? 'workflow',
      source: options.source ?? 'user',
      label: command.label,
      id: command.id,
      baseRevision: options.baseRevision,
      ...(mergeKey === undefined ? {} : { mergeKey }),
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

  /**
   * 跳到 History 里的任意 entry（`-1` = 初始状态），逐条倒带/重放。
   * 越界抛 `RangeError`、非整数抛 `TypeError`：History Panel 只发合法下标，
   * 越界说明调用方算错了，静默夹取只会把错误藏起来。
   */
  async jumpTo(index: number): Promise<void> {
    await this.transactions.jumpTo(index)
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
