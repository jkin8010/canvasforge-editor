import type { LayoutStorage, WorkspaceLayout } from './types.js'

export class MemoryLayoutStorage implements LayoutStorage {
  private readonly store = new Map<string, WorkspaceLayout>()

  load(key: string): WorkspaceLayout | null {
    const layout = this.store.get(key)
    return layout ? structuredClone(layout) : null
  }

  save(key: string, layout: WorkspaceLayout): void {
    this.store.set(key, structuredClone(layout))
  }
}
