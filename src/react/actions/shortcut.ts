import type { ActionShortcut } from './types.js'

export type ShortcutPlatform = 'mac' | 'other'

/**
 * 平台探测：只在浏览器里判断，SSR/Node 下按非 mac 处理（文本仍可渲染）。
 *
 * 只读 navigator.userAgent：navigator.platform 已废弃且被 UA 精简后价值更低。
 * SSR 场景不要依赖本函数——服务端与浏览器可能给出不同答案，导致水合文本不一致；
 * 那类调用方应显式传 platform。
 */
export function detectShortcutPlatform(): ShortcutPlatform {
  if (typeof navigator === 'undefined') return 'other'
  return /macintosh|mac os x|iphone|ipad|ipod/i.test(navigator.userAgent) ? 'mac' : 'other'
}

/**
 * 命名键的显示文本。
 *
 * 用 Map 而不是对象字面量：对象查找会命中 Object.prototype，
 * 一个 key 为 'constructor' / 'toString' 的描述符会把函数源码塞进菜单。
 * 两个平台共用这张表——非 mac 上 ' ' 直接 toUpperCase 会渲染成不可见的「Ctrl+ 」。
 */
const KEY_LABELS = new Map<string, string>([
  ['Enter', 'Enter'],
  ['Escape', 'Esc'],
  ['Backspace', 'Backspace'],
  ['Delete', 'Del'],
  ['Tab', 'Tab'],
  [' ', 'Space'],
  ['ArrowUp', 'Up'],
  ['ArrowDown', 'Down'],
  ['ArrowLeft', 'Left'],
  ['ArrowRight', 'Right'],
])

/** macOS 上的符号写法：命名键不映射会显示成 "Enter"，与系统菜单不一致。 */
const MAC_KEY_LABELS = new Map<string, string>([
  ['Enter', '↩'],
  ['Escape', '⎋'],
  ['Backspace', '⌫'],
  ['Delete', '⌦'],
  ['Tab', '⇥'],
  [' ', 'Space'],
  ['ArrowUp', '↑'],
  ['ArrowDown', '↓'],
  ['ArrowLeft', '←'],
  ['ArrowRight', '→'],
])

/**
 * 把快捷键描述格式化成菜单右侧的提示文本。
 *
 * macOS 用符号（⇧⌘Z），其他平台用加号（Ctrl+Shift+Z）：两边的肌肉记忆不同，
 * 用同一种写法会让其中一边的用户读错。
 */
export function formatShortcut(shortcut: ActionShortcut, platform: ShortcutPlatform): string {
  const raw = shortcut.key
  const textual = KEY_LABELS.get(raw) ?? (raw.length === 1 ? raw.toUpperCase() : raw)
  if (platform === 'mac') {
    const parts: string[] = []
    if (shortcut.alt) parts.push('⌥')
    if (shortcut.shift) parts.push('⇧')
    if (shortcut.mod) parts.push('⌘')
    parts.push(MAC_KEY_LABELS.get(raw) ?? textual)
    return parts.join('')
  }
  const parts: string[] = []
  if (shortcut.mod) parts.push('Ctrl')
  if (shortcut.alt) parts.push('Alt')
  if (shortcut.shift) parts.push('Shift')
  parts.push(textual)
  return parts.join('+')
}
