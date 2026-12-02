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
/**
 * 键盘事件是否命中这条快捷键。
 *
 * 匹配规则必须与 formatShortcut 的渲染一致，否则「菜单上写着 ⌘Z、按下去没反应」。
 * - mod 在 mac 上是 ⌘(metaKey)，其他平台是 Ctrl(ctrlKey)；对面平台的那个键不算命中，
 *   这样 Ctrl+Z 与 Cmd+Z 不会在同一个平台重复触发同一条动作。
 * - 单字符按键不分大小写（Shift+z 的 event.key 是 'Z'），命名键（Enter/ArrowDown）逐字比较。
 * - 描述符没有 shift/alt 时，事件也不能带这两个修饰键：否则 ⌘⇧Z（重做）会先命中 ⌘Z（撤销）。
 */
export function matchesShortcut(
  shortcut: ActionShortcut,
  event: {
    readonly key: string
    readonly metaKey: boolean
    readonly ctrlKey: boolean
    readonly shiftKey: boolean
    readonly altKey: boolean
    readonly code?: string
  },
  platform: ShortcutPlatform,
): boolean {
  const modPressed = platform === 'mac' ? event.metaKey : event.ctrlKey
  if (shortcut.mod === true) {
    if (!modPressed) return false
    /* 另一平台的修饰键不参与：mac 上 Ctrl+⌘Z 仍是 ⌘Z 的另一种按法，不能让同一条动作有两种语义。 */
    if (platform === 'mac' ? event.ctrlKey : event.metaKey) return false
  } else if (event.metaKey || event.ctrlKey) {
    return false
  }
  if ((shortcut.shift === true) !== event.shiftKey) return false
  if ((shortcut.alt === true) !== event.altKey) return false
  const expected = shortcut.key
  if (expected.length === 1) {
    if (event.key.toLowerCase() === expected.toLowerCase()) return true
    /*
     * macOS 上 ⌥ 会改写 event.key（⌥Z 给出 'Ω'，⌥⌘I 给出 'ˆ'），只比 key 会让
     * "菜单写着 ⌥⌘Z、按下去没反应"。带 alt 时退回物理键位 event.code。
     */
    if (shortcut.alt === true && event.code !== undefined) return physicalCode(expected) === event.code
    return false
  }
  return event.key === expected
}

/**
 * 键盘事件是否命中这条动作的任一键位（主键位 + 备用键位）。
 *
 * 单列出来是因为分发器（菜单栏、EditorProvider）都要用同一个判定：
 * 谁自己写一份「有没有 shortcut」的判断，备用键位就会在另一条路径上失效。
 */
export function matchesActionShortcut(
  action: { readonly shortcut?: ActionShortcut; readonly aliases?: readonly ActionShortcut[] },
  event: {
    readonly key: string
    readonly metaKey: boolean
    readonly ctrlKey: boolean
    readonly shiftKey: boolean
    readonly altKey: boolean
    readonly code?: string
  },
  platform: ShortcutPlatform,
): boolean {
  if (action.shortcut !== undefined && matchesShortcut(action.shortcut, event, platform)) return true
  return action.aliases?.some((alias) => matchesShortcut(alias, event, platform)) ?? false
}

/** 单字符键对应的物理键位（KeyboardEvent.code），只在 alt 改写 key 时兜底。 */
function physicalCode(key: string): string | undefined {
  if (/^[a-z]$/i.test(key)) return 'Key' + key.toUpperCase()
  if (/^[0-9]$/.test(key)) return 'Digit' + key
  return PHYSICAL_CODES.get(key)
}

const PHYSICAL_CODES = new Map<string, string>([
  [' ', 'Space'],
  ['-', 'Minus'],
  ['=', 'Equal'],
  ['/', 'Slash'],
  ['.', 'Period'],
  [',', 'Comma'],
  [';', 'Semicolon'],
  ["'", 'Quote'],
  ['[', 'BracketLeft'],
  [']', 'BracketRight'],
  ['\\', 'Backslash'],
  ['`', 'Backquote'],
])
/**
 * 同一条快捷键的 ARIA 写法，用于 `aria-keyshortcuts`。
 *
 * AT 只认 KeyEvent 的键名（`Meta` / `Control` / `Shift` / `Alt` + `Z`），不认菜单上显示的
 * `⇧⌘Z`。两种写法必须来自同一份描述符，否则读屏用户听到的键和画面上写的会分叉。
 */
export function formatAriaShortcut(shortcut: ActionShortcut, platform: ShortcutPlatform): string {
  const parts: string[] = []
  if (shortcut.mod === true) parts.push(platform === 'mac' ? 'Meta' : 'Control')
  if (shortcut.alt === true) parts.push('Alt')
  if (shortcut.shift === true) parts.push('Shift')
  const raw = shortcut.key
  if (raw === ' ') parts.push('Space')
  else if (raw.length === 1) parts.push(raw.toUpperCase())
  else parts.push(raw)
  return parts.join('+')
}
