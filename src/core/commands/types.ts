import type { EditorDocument } from '../document/index.js'
import type { DocumentPatch } from '../../engine/types.js'

export interface CommandContext {
  getDocument(): EditorDocument
  applyPatches(patches: readonly DocumentPatch[]): Promise<void>
}

export interface Command {
  readonly id: string
  readonly label: string
  execute(context: CommandContext): Promise<void>
  undo?(context: CommandContext): Promise<void>
}

export interface HistoryEntry {
  command: Command
  patches: readonly DocumentPatch[]
}

export interface HistoryState {
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly entries: readonly { label: string }[]
  readonly currentIndex: number
}
