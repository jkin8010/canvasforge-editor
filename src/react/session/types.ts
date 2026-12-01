import type { EditorEngine } from '../../engine/index.js'
import type { EditorDocument } from '../../core/index.js'
import type { EngineFactory } from '../../engine/index.js'
import type { EditorDiagnostic } from '../types.js'

export type EditorSessionStatus =
  | { state: 'idle' }
  | { state: 'mounting' }
  | { state: 'ready'; engine: EditorEngine }
  | { state: 'error'; error: unknown }

export interface EditorSessionValue {
  status: EditorSessionStatus
  setMountElement(element: HTMLElement | null): void
  retry(): void
}

export interface EditorSessionProviderProps {
  engineFactory: EngineFactory
  document: EditorDocument
  onDiagnostic?: (diagnostic: EditorDiagnostic) => void
  children: React.ReactNode
}
