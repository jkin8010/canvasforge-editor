const registeredScopes: string[] = []

/** Register an editor as the foreground keyboard shortcut scope. */
export function registerEditorKeyboardScope(scopeId: string): () => void {
  activateEditorKeyboardScope(scopeId)
  return () => {
    const index = registeredScopes.lastIndexOf(scopeId)
    if (index < 0) return
    registeredScopes.splice(index, 1)
  }
}

/** Bring a mounted workspace to the foreground after pointer or focus input. */
export function activateEditorKeyboardScope(scopeId: string): void {
  const existingIndex = registeredScopes.lastIndexOf(scopeId)
  if (existingIndex >= 0) registeredScopes.splice(existingIndex, 1)
  registeredScopes.push(scopeId)
}

/** Restore the workspace containing an element to the foreground scope. */
export function activateEditorKeyboardScopeForElement(element: Element | null): void {
  const workspace = element?.closest('[data-canvasforge-workspace-scope]')
  const scopeId = workspace?.getAttribute('data-canvasforge-workspace-scope')
  if (scopeId) activateEditorKeyboardScope(scopeId)
}

export function isActiveEditorKeyboardScope(scopeId: string): boolean {
  return registeredScopes.at(-1) === scopeId
}

/**
 * Prevent an ancestor workspace from stealing shortcuts through a nested modal.
 * The workspace rendered inside the boundary may activate normally; ancestors may not.
 */
export function shouldActivateEditorKeyboardScope(
  workspaceRoot: Element,
  eventTarget: EventTarget | null,
): boolean {
  if (!(eventTarget instanceof Element)) return false
  const boundary = eventTarget.closest('[data-canvasforge-keyboard-scope-boundary]')
  return !boundary || boundary.contains(workspaceRoot)
}
