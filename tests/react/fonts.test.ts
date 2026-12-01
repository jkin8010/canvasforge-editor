// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'

import {
  ALL_FONTS, CJK_FONTS, LATIN_FONTS, SYSTEM_FONTS, findFont, listFontsForUi,
} from '../../src/react/fonts/font-catalog.js'
import {
  FONT_IM_CJK_URL, FONT_IM_LATIN_URL, areFontsInjected, loadFonts, resetFontLoaderForTests,
} from '../../src/react/fonts/font-loader.js'

describe('font catalog', () => {
  it('has no duplicate family names across groups', () => {
    const families = ALL_FONTS.map((font) => font.family)
    expect(new Set(families).size).toBe(families.length)
  })

  it('covers both CJK and latin groups', () => {
    expect(CJK_FONTS.length).toBeGreaterThanOrEqual(6)
    expect(LATIN_FONTS.length).toBeGreaterThanOrEqual(14)
    expect(SYSTEM_FONTS.every((font) => font.loadable === false)).toBe(true)
  })

  it('looks up fonts by family', () => {
    expect(findFont('Noto Sans SC')?.labelZh).toBe('思源黑体')
    expect(findFont('nonexistent-font')).toBeUndefined()
  })

  it('marks CJK fonts as cjk-script and keeps latin fonts separate', () => {
    expect(CJK_FONTS.every((font) => font.scripts.includes('cjk'))).toBe(true)
    expect(LATIN_FONTS.every((font) => font.scripts.includes('latin'))).toBe(true)
  })

  it('lists system fonts first for the UI', () => {
    const list = listFontsForUi()
    expect(list.slice(0, SYSTEM_FONTS.length).map((font) => font.family)).toEqual(
      SYSTEM_FONTS.map((font) => font.family),
    )
  })
})

describe('font loader', () => {
  beforeEach(() => {
    resetFontLoaderForTests()
    document.head.innerHTML = ''
  })

  it('injects both stylesheets once', () => {
    const urls = loadFonts()
    expect(urls).toEqual([FONT_IM_CJK_URL, FONT_IM_LATIN_URL])
    expect(document.head.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(2)
    expect(areFontsInjected()).toBe(true)
  })

  it('is idempotent across repeated calls', () => {
    loadFonts()
    loadFonts()
    loadFonts()
    expect(document.head.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(2)
  })

  it('skips injection when provider is none', () => {
    expect(loadFonts({ provider: 'none' })).toEqual([])
    expect(document.head.querySelectorAll('link')).toHaveLength(0)
  })

  it('honours a custom stylesheet url', () => {
    const urls = loadFonts({ stylesheetUrl: 'https://example.test/fonts.css' })
    expect(urls).toEqual(['https://example.test/fonts.css'])
    const link = document.head.querySelector('link')
    expect(link?.getAttribute('href')).toBe('https://example.test/fonts.css')
    expect(link?.getAttribute('data-canvasforge-font')).toBe('https://example.test/fonts.css')
  })
})
