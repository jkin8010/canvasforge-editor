import type { ActionShortcut } from './types.js'

export type ShortcutPlatform = 'mac' | 'other'

/** 平台探测：只在浏览器里判断，SSR/Node 下按非 mac 处理（文本仍可渲染）。 */
export function detectShortcutPlatform(): ShortcutPlatform {
  if (typeof navigator === 'undefined') return 'other'
  const source = (navigator.userAgent ?? '') + ' ' + (navigator.platform ?? '')
  return /mac|iphone|ipad|ipod/i.test(source) ? 'mac' : 'other'
}

/**
 * 把快捷键描述格式化成菜单右侧的提示文本。
 *
 * macOS 用符号（⇧⌘Z），其他平台用加号（Ctrl+Shift+Z）：两边的肌肉记忆不同，
 * 用同一种写法会让其中一边的用户读错。
 */
export function formatShortcut(shortcut: ActionShortcut, platform: ShortcutPlatform): string {
  const key = shortcut.key.length === 1 ? shortcut.key.toUpperCase() : shortcut.key
  if (platform === 'mac') {
    const parts: string[] = []
    if (shortcut.alt) parts.push('⌥')
    if (shortcut.shift) parts.push('⇧')
    if (shortcut.mod) parts.push('⌘')
    parts.push(key)
    return parts.join('')
  }
  const parts: string[] = []
  if (shortcut.mod) parts.push('Ctrl')
  if (shortcut.alt) parts.push('Alt')
  if (shortcut.shift) parts.push('Shift')
  parts.push(key)
  return parts.join('+')
}
