import { describe, expect, it } from 'vitest'
// 故意从 service.js 直连，不经过 src/i18n/index.js，也不 import bundles：
// 基础语言包只在包入口注册，这里要验证的正是「一个包都没有」时的显式失败。
import { createI18n, createMemoryLocaleStorage } from '../../src/i18n/service.js'
import type { LocaleBundle } from '../../src/i18n/types.js'

const minimalBundle: LocaleBundle = {
  locale: 'en-US',
  label: 'English',
  // messages 是嵌套命名空间，不是扁平点号键。
  messages: { editor: { test: { hello: 'hello' } } },
}

describe('createI18n without any bundle', () => {
  it('fails loudly instead of returning a dictionary of missing keys', () => {
    expect(() => createI18n({ storage: createMemoryLocaleStorage() })).toThrow(/I18N_NO_BUNDLES/)
  })

  it('accepts bundles passed by the host', () => {
    const i18n = createI18n({ storage: createMemoryLocaleStorage(), bundles: [minimalBundle], locale: 'en-US' })
    expect(i18n.locale).toBe('en-US')
    expect(i18n.locales).toContain('en-US')
    expect(i18n.t('editor.test.hello')).toBe('hello')
  })
})
