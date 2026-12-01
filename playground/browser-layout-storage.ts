import {
  normalizeWorkspaceLayout,
  WORKSPACE_LAYOUT_KEY,
  type LayoutStorage,
  type WorkspaceLayout,
} from '../src/react/layout/index.js'

export function createBrowserLayoutStorage(
  storage: Storage,
): LayoutStorage {
  return {
    load(key = WORKSPACE_LAYOUT_KEY): WorkspaceLayout | null {
      const raw = storage.getItem(key)
      if (!raw) return null
      try {
        return normalizeWorkspaceLayout(JSON.parse(raw))
      } catch {
        return null
      }
    },
    save(key = WORKSPACE_LAYOUT_KEY, layout: WorkspaceLayout): void {
      try {
        storage.setItem(key, JSON.stringify(layout))
      } catch {
        // ignore quota errors
      }
    },
  }
}
