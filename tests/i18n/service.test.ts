import { describe, expect, it, vi } from 'vitest'

import {
  createI18n,
  createMemoryLocaleStorage,
  DEFAULT_LOCALE,
  FALLBACK_LOCALE,
  localeCandidates,
  MissingI18nKeyError,
  resolveAvailableLocale,
  resolveLocale,
  SUPPORTED_LOCALES,
} from '../../src/i18n/index.js'
import type { LocaleBundle } from '../../src/i18n/index.js'

const TEST_BUNDLES: readonly LocaleBundle[] = [
  {
    locale: 'zh-CN',
    label: '简体中文',
    messages: {
      editor: {
        app: { loading: '正在载入…', loadFailed: '载入失败。', retry: '重试', dismiss: '关闭', panelError: '面板出错' },
        count: { one: '{count} 个图层', other: '{count} 个图层' },
        greeting: '你好，{name}',
      },
    },
  },
  {
    locale: 'en-US',
    label: 'English',
    messages: {
      editor: {
        app: { loading: 'Loading…', loadFailed: 'Failed to load.', retry: 'Retry', dismiss: 'Dismiss', panelError: 'Panel error' },
        count: { one: '{count} layer', other: '{count} layers' },
        greeting: 'Hello, {name}',
      },
    },
  },
]

function serviceWith(options: Parameters<typeof createI18n>[0] = {}) {
  return createI18n({ bundles: TEST_BUNDLES, storage: createMemoryLocaleStorage(), strict: true, browserLocale: 'en-US', ...options })
}

describe('i18n locale negotiation', () => {
  it('resolves the documented order: stored → injected → browser → default', () => {
    const available = SUPPORTED_LOCALES
    expect(resolveLocale({ stored: 'en-US', injected: 'zh-CN', browser: 'en-US', available })).toBe('en-US')
    expect(resolveLocale({ injected: 'en-US', browser: 'zh-CN', available })).toBe('en-US')
    expect(resolveLocale({ browser: 'en-US', available })).toBe('en-US')
    expect(resolveLocale({ available })).toBe(DEFAULT_LOCALE)
  })

  it('falls back by language subtag and finally to the default locale', () => {
    expect(localeCandidates('zh-Hant-HK')).toEqual(['zh-Hant-HK', 'zh-Hant', 'zh'])
    expect(resolveAvailableLocale('en-GB', SUPPORTED_LOCALES)).toBe('en-US')
    expect(resolveAvailableLocale('zh-Hant-HK', SUPPORTED_LOCALES)).toBe('zh-CN')
    expect(resolveAvailableLocale('ja-JP', SUPPORTED_LOCALES)).toBe(DEFAULT_LOCALE)
  })

  it('uses the stored explicit choice before the host injected locale', () => {
    const i18n = serviceWith({ locale: 'zh-CN', storage: createMemoryLocaleStorage('en-US') })
    expect(i18n.locale).toBe('en-US')
    expect(i18n.requestedLocale).toBe('en-US')
  })

  it('prefers the host injected locale when the user has no stored choice', () => {
    const i18n = serviceWith({ locale: 'en-US' })
    expect(i18n.locale).toBe('en-US')
  })

  it('falls back to the browser locale and then the default', () => {
    expect(serviceWith({ browserLocale: 'en-GB' }).locale).toBe('en-US')
    expect(serviceWith({ browserLocale: 'fr-FR' }).locale).toBe(DEFAULT_LOCALE)
  })
})

describe('i18n lookup and formatting', () => {
  it('interpolates named parameters without touching unknown placeholders', () => {
    const i18n = serviceWith({ locale: 'zh-CN', browserLocale: 'zh-CN' })
    expect(i18n.t('editor.greeting', { name: '小明' })).toBe('你好，小明')
    expect(i18n.t('editor.greeting')).toBe('你好，{name}')
  })

  it('selects plural forms through Intl.PluralRules for both locales', () => {
    const zh = serviceWith({ locale: 'zh-CN', browserLocale: 'zh-CN' })
    expect(zh.plural('editor.count', 1)).toBe('1 个图层')
    expect(zh.plural('editor.count', 3)).toBe('3 个图层')
    const en = serviceWith({ locale: 'en-US' })
    expect(en.plural('editor.count', 1)).toBe('1 layer')
    expect(en.plural('editor.count', 3)).toBe('3 layers')
  })

  it('formats numbers, dates and relative times per locale', () => {
    const zh = serviceWith({ locale: 'zh-CN', browserLocale: 'zh-CN' })
    const en = serviceWith({ locale: 'en-US' })
    expect(zh.formatNumber(1234567.89)).toBe(en.formatNumber(1234567.89))
    expect(zh.formatNumber(0.25, { style: 'percent' })).toBe('25%')
    expect(zh.formatDate(new Date(0), { dateStyle: 'medium' })).toContain('1970')
    expect(zh.formatDate(new Date(0), { dateStyle: 'medium' })).not.toBe(en.formatDate(new Date(0), { dateStyle: 'medium' }))
    expect(zh.formatRelativeTime(-1, 'day')).toContain('天')
  })
})

describe('i18n missing keys', () => {
  it('throws in strict (dev/test) mode and records a diagnostic', () => {
    const onDiagnostic = vi.fn()
    const i18n = serviceWith({ locale: 'zh-CN', browserLocale: 'zh-CN', onDiagnostic })
    expect(() => i18n.t('editor.app.missing')).toThrow(MissingI18nKeyError)
    expect(i18n.diagnostics.filter((item) => item.kind === 'missing-key')).toHaveLength(1)
    expect(onDiagnostic).toHaveBeenCalledTimes(1)
    // 同一个 key 只上报一次
    expect(() => i18n.t('editor.app.missing')).toThrow(MissingI18nKeyError)
    expect(i18n.diagnostics.filter((item) => item.kind === 'missing-key')).toHaveLength(1)
  })

  it('falls back to en-US in production mode and never returns a raw key', () => {
    const onDiagnostic = vi.fn()
    const bundleZh: LocaleBundle = {
      locale: 'zh-CN',
      label: '简体中文',
      messages: { editor: { app: { loading: '正在载入…' } } },
    }
    const bundleEn: LocaleBundle = {
      locale: 'en-US',
      label: 'English',
      messages: { editor: { app: { loading: 'Loading…', retry: 'Retry' } } },
    }
    const i18n = createI18n({ locale: 'zh-CN', storage: createMemoryLocaleStorage(), strict: false, browserLocale: 'zh-CN', bundles: [bundleZh, bundleEn], onDiagnostic })
    expect(i18n.locale).toBe('zh-CN')
    expect(i18n.t('editor.app.retry')).toBe('Retry')          // 回退到 en-US
    expect(i18n.t('editor.app.unknownKey')).not.toBe('editor.app.unknownKey')
    expect(i18n.t('editor.app.unknownKey')).toMatch(/unknown key/i)
    expect(onDiagnostic).toHaveBeenCalledWith(expect.objectContaining({ kind: 'missing-key', key: 'editor.app.unknownKey' }))
    expect(FALLBACK_LOCALE).toBe('en-US')
  })
})

describe('i18n runtime switching and lazy loading', () => {
  it('switches locale at runtime and persists the explicit choice', () => {
    const storage = createMemoryLocaleStorage()
    const i18n = createI18n({ storage, strict: true, browserLocale: 'zh-CN', bundles: TEST_BUNDLES })
    expect(i18n.locale).toBe('zh-CN')
    i18n.setLocale('en-US')
    expect(i18n.locale).toBe('en-US')
    expect(storage.read()).toBe('en-US')
  })

  it('registers and lazily loads additional locales without throwing on failure', async () => {
    const onDiagnostic = vi.fn()
    const i18n = createI18n({ storage: createMemoryLocaleStorage(), strict: true, browserLocale: 'zh-CN', bundles: TEST_BUNDLES, onDiagnostic })
    i18n.registerLocale({ locale: 'ja-JP', label: '日本語', messages: { editor: { app: { loading: '読み込み中…' } } } })
    expect(i18n.locales).toContain('ja-JP')
    i18n.setLocale('ja-JP')
    expect(i18n.t('editor.app.loading')).toBe('読み込み中…')

    await i18n.loadLocale('de-DE', async () => { throw new Error('network down') })
    expect(i18n.locales).not.toContain('de-DE')
    expect(onDiagnostic).toHaveBeenCalledWith(expect.objectContaining({ kind: 'locale-load-failed', locale: 'de-DE' }))
    // 失败后仍能正常取文案（回退链完好）
    expect(i18n.t('editor.app.loading')).toBe('読み込み中…')
  })

  it('keeps the default locale a single configuration point', async () => {
    const config = await import('../../src/i18n/config.js')
    expect(config.DEFAULT_LOCALE).toBe('zh-CN')
    expect(config.SUPPORTED_LOCALES).toEqual(['zh-CN', 'en-US'])
    expect(config.FALLBACK_LOCALE).toBe('en-US')
  })
})
