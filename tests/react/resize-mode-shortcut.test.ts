import { describe, expect, it } from 'vitest'
import { DEFAULT_RESIZE_MODE } from '../../src/engine/types.js'
import {
  isEditableTarget,
  isResizeModeShortcut,
  nextResizeMode,
} from '../../src/react/editor/resize-mode-shortcut.js'

const shiftZ = { key: 'Z', shiftKey: true, ctrlKey: false, metaKey: false, altKey: false }

describe('resize mode shortcut', () => {
  it('accepts a bare Shift+Z in either key case', () => {
    expect(isResizeModeShortcut({ ...shiftZ })).toBe(true)
    expect(isResizeModeShortcut({ ...shiftZ, key: 'z' })).toBe(true)
  })

  it('never takes over the undo/redo shortcuts', () => {
    // editor-provider.tsx keeps Ctrl/Cmd+Z = Undo and Ctrl/Cmd+Shift+Z = Redo.
    expect(isResizeModeShortcut({ ...shiftZ, ctrlKey: true })).toBe(false)
    expect(isResizeModeShortcut({ ...shiftZ, metaKey: true })).toBe(false)
  })

  it('leaves Alt to its own official meaning (scale around the center)', () => {
    expect(isResizeModeShortcut({ ...shiftZ, altKey: true })).toBe(false)
  })

  it('ignores plain Z, other keys and key auto-repeat', () => {
    expect(isResizeModeShortcut({ ...shiftZ, shiftKey: false })).toBe(false)
    expect(isResizeModeShortcut({ ...shiftZ, key: 'y' })).toBe(false)
    expect(isResizeModeShortcut({ ...shiftZ, repeat: true })).toBe(false)
  })

  it('does not fire while typing inside an editable element', () => {
    for (const target of [{ tagName: 'INPUT' }, { tagName: 'TEXTAREA' }, { tagName: 'SELECT' }, { isContentEditable: true }]) {
      expect(isResizeModeShortcut({ ...shiftZ, target })).toBe(false)
    }
    expect(isResizeModeShortcut({ ...shiftZ, target: { tagName: 'DIV' } })).toBe(true)
    expect(isResizeModeShortcut({ ...shiftZ, target: null })).toBe(true)
    expect(isEditableTarget(null)).toBe(false)
    expect(isEditableTarget({ tagName: 'INPUT' })).toBe(true)
  })

  it('starts in size mode and toggles persistently in both directions', () => {
    expect(DEFAULT_RESIZE_MODE).toBe('size')
    expect(nextResizeMode('size')).toBe('scale')
    expect(nextResizeMode('scale')).toBe('size')
  })
})
