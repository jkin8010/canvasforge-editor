/**
 * 无 React 依赖的 i18n 入口（服务/CSS 之外的最小面）。
 *
 * 包根与 `src/i18n/index.ts` 还导出 I18nProvider 等 React 绑定，宿主若只想在
 * SSR/Node/CLI 里建 i18n 实例，从 `@jkin8010/canvasforge-editor/i18n` 取，
 * 不必把 react 拉进依赖图。
 */

export { DEFAULT_LOCALE, FALLBACK_LOCALE, LOCALE_PREFERENCE_KEY, SUPPORTED_LOCALES } from './config.js'
export type { SupportedLocale } from './config.js'
export {
  createBrowserLocaleStorage,
  createI18n,
  createMemoryLocaleStorage,
  localeCandidates,
  MissingI18nKeyError,
  resolveAvailableLocale,
  resolveLocale,
} from './service.js'
export type { MutableI18n } from './service.js'
export { BASE_LOCALE_BUNDLES, enUS, zhCN } from './bundles/index.js'
export type { I18n, I18nDiagnostic, I18nOptions, I18nParams, LocaleBundle, LocalePreferenceStorage, MessageShape } from './types.js'
