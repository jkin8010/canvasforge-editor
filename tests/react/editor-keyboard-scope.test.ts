// @vitest-environment jsdom

import { describe, expect, it } from 'vitest'

import {
  activateEditorKeyboardScope,
  activateEditorKeyboardScopeForElement,
  isActiveEditorKeyboardScope,
  registerEditorKeyboardScope,
  shouldActivateEditorKeyboardScope,
} from '../../src/react/editor/editor-keyboard-scope.js'

describe('editor keyboard shortcut scope', () => {
  it('restores the parent scope after a nested editor is unmounted', () => {
    const unregisterParent = registerEditorKeyboardScope('parent')
    const unregisterMaskEditor = registerEditorKeyboardScope('mask-editor')

    expect(isActiveEditorKeyboardScope('mask-editor')).toBe(true)
    expect(isActiveEditorKeyboardScope('parent')).toBe(false)

    unregisterMaskEditor()

    expect(isActiveEditorKeyboardScope('parent')).toBe(true)
    unregisterParent()
    expect(isActiveEditorKeyboardScope('parent')).toBe(false)
  })

  it('makes the most recently interacted workspace the active scope', () => {
    const unregisterParent = registerEditorKeyboardScope('parent')
    const unregisterDialog = registerEditorKeyboardScope('dialog')

    activateEditorKeyboardScope('parent')

    expect(isActiveEditorKeyboardScope('parent')).toBe(true)
    expect(isActiveEditorKeyboardScope('dialog')).toBe(false)

    unregisterDialog()
    expect(isActiveEditorKeyboardScope('parent')).toBe(true)
    unregisterParent()
  })

  it('does not activate an ancestor workspace for events inside a modal boundary', () => {
    document.body.innerHTML = `
      <div data-canvasforge-workspace-scope="parent">
        <div data-canvasforge-keyboard-scope-boundary>
          <div data-canvasforge-workspace-scope="child"><button>inside</button></div>
          <button>backdrop</button>
        </div>
      </div>
    `
    const parent = document.querySelector('[data-canvasforge-workspace-scope="parent"]')!
    const child = document.querySelector('[data-canvasforge-workspace-scope="child"]')!
    const inside = document.querySelector('[data-canvasforge-workspace-scope="child"] button')!
    const backdrop = document.querySelector('[data-canvasforge-keyboard-scope-boundary] button')!

    expect(shouldActivateEditorKeyboardScope(parent, inside)).toBe(false)
    expect(shouldActivateEditorKeyboardScope(child, inside)).toBe(true)
    expect(shouldActivateEditorKeyboardScope(parent, backdrop)).toBe(false)
    expect(shouldActivateEditorKeyboardScope(parent, parent)).toBe(true)
  })

  it('restores a modal owner scope before a nested scope finishes unmounting', () => {
    const unregisterParent = registerEditorKeyboardScope('parent')
    const unregisterChild = registerEditorKeyboardScope('child')
    document.body.innerHTML = '<div data-canvasforge-workspace-scope="parent"><div data-canvasforge-region="mask-editor-modal"></div></div>'
    const modal = document.querySelector('[data-canvasforge-region="mask-editor-modal"]')!

    activateEditorKeyboardScopeForElement(modal)

    expect(isActiveEditorKeyboardScope('parent')).toBe(true)
    expect(isActiveEditorKeyboardScope('child')).toBe(false)
    unregisterChild()
    expect(isActiveEditorKeyboardScope('parent')).toBe(true)
    unregisterParent()
  })
})
