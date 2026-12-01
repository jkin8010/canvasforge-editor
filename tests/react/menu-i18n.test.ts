// 0.3.0-alpha：Application Menu 与内置动作的 i18n key 必须在两个基础语言包里都能解析。
import { describe, expect, it } from 'vitest'

import { createI18n, createMemoryLocaleStorage } from '../../src/i18n/index.js'
import { createBuiltinActions } from '../../src/react/actions/builtin.js'
import { APPLICATION_MENUS } from '../../src/react/workspace/menu-model.js'

function i18nFor(locale: string) {
  return createI18n({
    locale,
    browserLocale: locale,
    storage: createMemoryLocaleStorage(),
    // 缺 key 抛错：拼错 key 会在这里失败，而不是静默回退到 key 本身。
    strict: true,
  })
}

const ACTIONS = createBuiltinActions()

describe('application menu i18n keys', () => {
  it('declares a menu label key in the editor.menu namespace', () => {
    for (const menu of APPLICATION_MENUS) {
      expect(menu.labelKey.startsWith('editor.menu.')).toBe(true)
    }
  })

  it('resolves every label and disabled reason in both base locales', () => {
    for (const locale of ['zh-CN', 'en-US']) {
      const i18n = i18nFor(locale)
      for (const menu of APPLICATION_MENUS) {
        expect(i18n.t(menu.labelKey), menu.labelKey).not.toBe(menu.labelKey)
      }
      for (const action of ACTIONS) {
        expect(i18n.t(action.labelKey), action.labelKey).not.toBe(action.labelKey)
        if (action.disabledReasonKey !== undefined) {
          expect(i18n.t(action.disabledReasonKey), action.disabledReasonKey).not.toBe(action.disabledReasonKey)
        }
      }
      expect(i18n.t('editor.menu.reason.unregistered', { action: 'select.all' })).toContain('select.all')
    }
  })

  it('keeps a menu-only reason key for unregistered actions', () => {
    for (const locale of ['zh-CN', 'en-US']) {
      const i18n = i18nFor(locale)
      expect(i18n.t('editor.menu.reason.unregistered', { action: 'x' })).not.toBe('editor.menu.reason.unregistered')
    }
  })
})