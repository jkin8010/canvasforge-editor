// 0.3.0-alpha：快捷键文本格式化与平台探测。
import { afterEach, describe, expect, it, vi } from 'vitest'

import { detectShortcutPlatform, formatShortcut } from '../../src/react/actions/shortcut.js'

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
