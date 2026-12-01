import type { ResizeMode } from '../../engine/types.js'

export interface ResizeModeShortcutEvent {
  key: string
  shiftKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  repeat?: boolean
  target?: unknown
}

export function isEditableTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false
  const element = target as { isContentEditable?: boolean; tagName?: string }
  return element.isContentEditable === true || /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName ?? '')
}

/**
 * 仅接受**裸** Shift+Z：
 * - 带 Ctrl/Cmd 的组合一律忽略（`editor-provider.tsx:341-342` 用
 *   Ctrl/Cmd+Z = Undo、Ctrl/Cmd+Shift+Z = Redo，绝不能被抢走）；
 * - 带 Alt 的组合忽略（Alt 只表示"围绕中心缩放"，见 Leafer 官方
 *   `getAround(around, altKey) → "center"`）；
 * - 长按自动重复忽略（否则会连续来回切换）；
 * - 在输入框/可编辑元素内打字忽略。
 *
 * 识别放在 React 侧，与 `isActiveEditorKeyboardScope` 同处：嵌套的 Mask Editor
 * 会把第二个 workspace（第二个引擎）推进作用域栈顶，只有栈顶的编辑器会被切换。
 */
export function isResizeModeShortcut(event: ResizeModeShortcutEvent): boolean {
  if (event.repeat) return false
  if (event.shiftKey !== true) return false
  if (event.ctrlKey || event.metaKey || event.altKey) return false
  if (event.key.toLowerCase() !== 'z') return false
  return !isEditableTarget(event.target)
}

export function nextResizeMode(mode: ResizeMode): ResizeMode {
  return mode === 'scale' ? 'size' : 'scale'
}
