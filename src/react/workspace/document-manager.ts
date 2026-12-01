import type { EditorDocument } from '../../core/index.js'

export interface ManagedDocument {
  document: EditorDocument
  dirty: boolean
}

export class DocumentManager {
  private readonly documents = new Map<string, ManagedDocument>()
  private activeId: string | null = null
  private readonly listeners = new Set<() => void>()

  constructor(documents: readonly EditorDocument[] = []) {
    for (const document of documents) this.open(document)
  }

  open(document: EditorDocument): void {
    this.documents.set(document.id, { document, dirty: false })
    if (!this.activeId) this.activeId = document.id
    this.emit()
  }

  close(documentId: string): void {
    this.documents.delete(documentId)
    if (this.activeId === documentId) {
      this.activeId = this.documents.keys().next().value ?? null
    }
    this.emit()
  }

  setActive(documentId: string): void {
    if (!this.documents.has(documentId)) throw new Error(`Unknown document: ${documentId}`)
    this.activeId = documentId
    this.emit()
  }

  update(document: EditorDocument, dirty = true): void {
    if (!this.documents.has(document.id)) throw new Error(`Unknown document: ${document.id}`)
    this.documents.set(document.id, { document, dirty })
    this.emit()
  }

  getActive(): ManagedDocument | undefined {
    return this.activeId ? this.documents.get(this.activeId) : undefined
  }

  getAll(): readonly ManagedDocument[] {
    return [...this.documents.values()]
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(): void {
    for (const listener of this.listeners) listener()
  }
}

