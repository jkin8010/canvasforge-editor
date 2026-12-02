import { describe, expect, it } from 'vitest'

import { BASE_LOCALE_BUNDLES } from '../../src/i18n/bundles/index.js'
import { SUPPORTED_LOCALES } from '../../src/i18n/config.js'
import * as headless from '../../src/i18n/headless.js'
import * as barrel from '../../src/i18n/index.js'

describe('i18n bundles', () => {
  it('ships exactly one base bundle per supported locale', () => {
    expect([...BASE_LOCALE_BUNDLES.map((bundle) => bundle.locale)].sort()).toEqual([...SUPPORTED_LOCALES].sort())
  })

  it('keeps the headless entry free of React bindings', () => {
    // 宿主在 SSR/Node/CLI 里只需要实例；把 I18nProvider 留在 index.ts 才是刻意的选择。
    expect(typeof headless.createI18n).toBe('function')
    expect('I18nProvider' in headless).toBe(false)
    expect('useI18n' in headless).toBe(false)
    expect(typeof barrel.createI18n).toBe('function')
  })
})
