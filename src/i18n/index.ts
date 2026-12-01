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
export { I18nProvider, useI18n, useI18nOptional, useLocaleSwitch } from './provider.js'
export type { I18nProviderProps } from './provider.js'
export { BASE_LOCALE_BUNDLES, enUS, zhCN } from './bundles/index.js'
export type { I18n, I18nDiagnostic, I18nOptions, I18nParams, LocaleBundle, LocalePreferenceStorage, MessageShape } from './types.js'
