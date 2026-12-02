// 0.3.0-alpha：快捷键文本格式化与平台探测。
import { afterEach, describe, expect, it, vi } from 'vitest'

import { detectShortcutPlatform, formatAriaShortcut, formatShortcut, matchesActionShortcut, matchesShortcut } from '../../src/react/actions/shortcut.js'

/** 只给 matchesShortcut 需要的字段，其余按"没按"处理。 */
function key(overrides: Partial<{ key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) {
  return { key: 'z', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...overrides }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('formatShortcut', () => {
  it('formats mac shortcuts with symbols in the system order', () => {
    expect(formatShortcut({ key: 'z', mod: true }, 'mac')).toBe('⌘Z')
    expect(formatShortcut({ key: 'z', mod: true, shift: true }, 'mac')).toBe('⇧⌘Z')
    expect(formatShortcut({ key: 'i', mod: true, shift: true, alt: true }, 'mac')).toBe('⌥⇧⌘I')
  })

  it('formats other platforms with names joined by plus', () => {
    expect(formatShortcut({ key: 'z', mod: true }, 'other')).toBe('Ctrl+Z')
    expect(formatShortcut({ key: 'z', mod: true, shift: true }, 'other')).toBe('Ctrl+Shift+Z')
    expect(formatShortcut({ key: 'i', mod: true, alt: true }, 'other')).toBe('Ctrl+Alt+I')
  })

  it('maps named keys to their mac glyphs', () => {
    expect(formatShortcut({ key: 'Enter' }, 'mac')).toBe('↩')
    expect(formatShortcut({ key: 'Escape' }, 'mac')).toBe('⎋')
    expect(formatShortcut({ key: 'ArrowDown' }, 'mac')).toBe('↓')
    // 非 mac 用可读名字：箭头符号在 Windows/Linux 菜单里不是惯例，
    // 但 '' 这种键名直接 toUpperCase 会渲染成不可见的 "Ctrl+ "。
    expect(formatShortcut({ key: 'Enter' }, 'other')).toBe('Enter')
    expect(formatShortcut({ key: 'ArrowDown' }, 'other')).toBe('Down')
    expect(formatShortcut({ key: ' ', mod: true }, 'other')).toBe('Ctrl+Space')
  })

  it('never looks key names up through Object.prototype', () => {
    // 对象字面量查找会命中 Object.prototype：'constructor' 会把函数源码塞进菜单。
    expect(formatShortcut({ key: 'constructor' }, 'mac')).toBe('constructor')
    expect(formatShortcut({ key: 'toString' }, 'other')).toBe('toString')
  })

  it('uppercases only single-character keys', () => {
    expect(formatShortcut({ key: 'a' }, 'other')).toBe('A')
    expect(formatShortcut({ key: 'F5' }, 'other')).toBe('F5')
  })
})

describe('detectShortcutPlatform', () => {
  it('falls back to a non-mac platform when there is no navigator', () => {
    vi.stubGlobal('navigator', undefined)
    expect(detectShortcutPlatform()).toBe('other')
  })

  it('detects mac from the user agent only', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' })
    expect(detectShortcutPlatform()).toBe('mac')
  })

  it('detects iOS devices', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' })
    expect(detectShortcutPlatform()).toBe('mac')
  })

  it('treats windows and linux as non-mac', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })
    expect(detectShortcutPlatform()).toBe('other')
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' })
    expect(detectShortcutPlatform()).toBe('other')
  })
})

describe('matchesShortcut', () => {
  it('maps mod to Command on mac and Control elsewhere', () => {
    expect(matchesShortcut({ key: 'z', mod: true }, key({ metaKey: true }), 'mac')).toBe(true)
    // mac 上按 Ctrl+Z 不该命中 ⌘Z：那是另一套系统手势。
    expect(matchesShortcut({ key: 'z', mod: true }, key({ ctrlKey: true }), 'mac')).toBe(false)
    expect(matchesShortcut({ key: 'z', mod: true }, key({ ctrlKey: true }), 'other')).toBe(true)
    expect(matchesShortcut({ key: 'z', mod: true }, key({ metaKey: true }), 'other')).toBe(false)
  })

  it('requires modifiers to match exactly', () => {
    const redo = { key: 'z', mod: true, shift: true }
    expect(matchesShortcut(redo, key({ metaKey: true, shiftKey: true }), 'mac')).toBe(true)
    // 少了 shift：⌘Z 是撤销，不能被当成重做。
    expect(matchesShortcut(redo, key({ metaKey: true }), 'mac')).toBe(false)
    expect(matchesShortcut({ key: 'z', mod: true }, key({ metaKey: true, shiftKey: true }), 'mac')).toBe(false)
    expect(matchesShortcut({ key: 'i', alt: true }, key({ key: 'i', altKey: true }), 'other')).toBe(true)
    expect(matchesShortcut({ key: 'i', alt: true }, key({ key: 'i', altKey: true, ctrlKey: true }), 'other')).toBe(false)
  })

  it('never matches a bare key pressed with an undeclared modifier', () => {
    // 没有 mod 的快捷键（如 Delete）不能在 ⌘Delete 上触发：那是另一条通路。
    expect(matchesShortcut({ key: 'Delete' }, key({ key: 'Delete' }), 'other')).toBe(true)
    expect(matchesShortcut({ key: 'Delete' }, key({ key: 'Delete', metaKey: true }), 'other')).toBe(false)
    expect(matchesShortcut({ key: 'Delete' }, key({ key: 'Delete', ctrlKey: true }), 'other')).toBe(false)
  })

  it('compares single characters case-insensitively and named keys verbatim', () => {
    expect(matchesShortcut({ key: 'Z', mod: true }, key({ metaKey: true }), 'mac')).toBe(true)
    expect(matchesShortcut({ key: 'z', mod: true }, key({ key: 'Z', metaKey: true }), 'mac')).toBe(true)
    expect(matchesShortcut({ key: 'Enter' }, key({ key: 'Enter' }), 'other')).toBe(true)
    expect(matchesShortcut({ key: 'Enter' }, key({ key: 'enter' }), 'other')).toBe(false)
    expect(matchesShortcut({ key: ' ' }, key({ key: ' ' }), 'other')).toBe(true)
  })

  it('falls back to the physical key when Alt rewrites the character', () => {
    // mac 上 ⌥Z 的 event.key 是 'Ω'：只比 key 的话 ⌥⌘Z 永远按不到。
    const optionZ = { ...key({ metaKey: true, altKey: true }), key: 'Ω', code: 'KeyZ' }
    expect(matchesShortcut({ key: 'z', mod: true, alt: true }, optionZ, 'mac')).toBe(true)
    expect(matchesShortcut({ key: 'z', mod: true, alt: true }, { ...optionZ, code: 'KeyY' }, 'mac')).toBe(false)
  })

  it('rejects the other platform modifier riding along', () => {
    // ⌃⌘Z 是系统级重做：当作 ⌘Z 执行会撤销用户没预期的东西。
    expect(matchesShortcut({ key: 'z', mod: true }, key({ metaKey: true, ctrlKey: true }), 'mac')).toBe(false)
    expect(matchesShortcut({ key: 'z', mod: true }, key({ metaKey: true, ctrlKey: true }), 'other')).toBe(false)
  })
})

describe('matchesActionShortcut', () => {
  /** 重做：主键位 ⇧⌘Z，备用 Ctrl+Y（Windows 肌肉记忆）。 */
  const redo = {
    shortcut: { key: 'z', mod: true, shift: true },
    aliases: [{ key: 'y', mod: true }],
  }

  it('matches the primary shortcut and every alias', () => {
    expect(matchesActionShortcut(redo, key({ key: 'z', shiftKey: true, ctrlKey: true }), 'other')).toBe(true)
    expect(matchesActionShortcut(redo, key({ key: 'y', ctrlKey: true }), 'other')).toBe(true)
    expect(matchesActionShortcut(redo, key({ metaKey: true, key: 'y' }), 'mac')).toBe(true)
  })

  it('does not treat an alias as a prefix of the primary', () => {
    // ⌘Y 不该命中撤销（⌘Z），否则同一个动作在两条路径上有两种语义。
    expect(matchesActionShortcut(redo, key({ metaKey: true, key: 'z' }), 'mac')).toBe(false)
    expect(matchesActionShortcut({ shortcut: { key: 'z', mod: true } }, key({ metaKey: true, key: 'y' }), 'mac')).toBe(false)
  })

  it('falls back to the primary when aliases are absent or empty', () => {
    expect(matchesActionShortcut({ shortcut: { key: 'a', mod: true } }, key({ key: 'a', ctrlKey: true }), 'other')).toBe(true)
    expect(matchesActionShortcut({ shortcut: { key: 'a', mod: true }, aliases: [] }, key({ key: 'b', ctrlKey: true }), 'other')).toBe(false)
  })
})

describe('formatAriaShortcut', () => {
  it('uses ARIA key names, not the visual glyphs', () => {
    // aria-keyshortcuts 只认 DOM 键名：'⌘Z' 读屏念不出来。
    expect(formatAriaShortcut({ key: 'z', mod: true }, 'mac')).toBe('Meta+Z')
    expect(formatAriaShortcut({ key: 'z', mod: true, shift: true }, 'mac')).toBe('Meta+Shift+Z')
    expect(formatAriaShortcut({ key: 'z', mod: true }, 'other')).toBe('Control+Z')
    expect(formatAriaShortcut({ key: ' ', mod: true }, 'mac')).toBe('Meta+Space')
    expect(formatAriaShortcut({ key: 'Enter' }, 'other')).toBe('Enter')
  })
})
