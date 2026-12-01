import type { EditorDocument } from '../document/index.js'
import type { DocumentPatch } from '../../engine/types.js'
import type { HistoryTransactionKind, HistoryTransactionSource } from '../history/history-types.js'

export interface CommandContext {
  getDocument(): EditorDocument
  applyPatches(patches: readonly DocumentPatch[]): Promise<void>
}

export interface Command {
  readonly id: string
  readonly label: string
  /**
   * 连续合并键：值相同、且在上一条记录之后 `mergeWindowMs` 内提交的 Command，
   * 会折叠成**一条** History entry（Typing / 连续 Transform / 连续 Brush Stroke）。
   * 不声明 = 永不合并。
   */
  readonly mergeKey?: string
  execute(context: CommandContext): Promise<void>
  undo?(context: CommandContext): Promise<void>
}

export interface HistoryEntry {
  command: Command
  patches: readonly DocumentPatch[]
}

/**
 * History entry 的只读摘要。
 *
 * 面板、Agent Bridge 与 History Panel 都只读这个摘要，拿不到补丁本体——
 * 补丁是撤销/重放的实现细节，暴露出去只会让调用方写出「猜补丁」的代码。
 */
export interface HistoryEntrySummary {
  readonly label: string
  readonly id: string
  readonly kind: HistoryTransactionKind
  readonly source: HistoryTransactionSource
  readonly affectedLayerIds: readonly string[]
  /** 该 entry 由几次提交合并而成；1 = 未合并。 */
  readonly mergeCount: number
}

export interface HistoryState {
  readonly canUndo: boolean
  readonly canRedo: boolean
  /**
   * 完整时间线（含已撤销的 entry）：`currentIndex` 之后的都是「已撤销、可重做」。
   * 面板要能画出灰色行并允许往前跳，因此不裁掉已撤销项。
   */
  readonly entries: readonly HistoryEntrySummary[]
  /** 已应用到文档的最后一个 entry 下标；`-1` = 初始状态。 */
  readonly currentIndex: number
}
