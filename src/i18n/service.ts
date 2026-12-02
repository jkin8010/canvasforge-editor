import { DEFAULT_LOCALE, FALLBACK_LOCALE, LOCALE_PREFERENCE_KEY, SUPPORTED_LOCALES } from './config.js'
import type { I18n, I18nDiagnostic, I18nOptions, I18nParams, LocaleBundle, LocalePreferenceStorage } from './types.js'

/** 开发/测试默认严格（缺 key 抛错）；生产回退。 */
function defaultStrict(): boolean {
  const env = (import.meta as { env?: { DEV?: boolean; MODE?: string } }).env
  if (env?.DEV === true) return true
  if (env?.MODE === 'test') return true
  const processEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
  if (processEnv?.NODE_ENV === 'test') return true
  return processEnv?.NODE_ENV !== 'production' && env?.DEV !== false
}

export class MissingI18nKeyError extends Error {
  constructor(readonly key: string, readonly locale: string) {
    super(`Missing i18n key "${key}" for locale "${locale}"`)
    this.name = 'MissingI18nKeyError'
  }
}

export function createMemoryLocaleStorage(initial?: string): LocalePreferenceStorage {
  let value = initial
  return {
    read: () => value,
    write: (locale) => { value = locale },
  }
}

export function createBrowserLocaleStorage(storage?: Storage): LocalePreferenceStorage {
  const target = storage ?? (typeof localStorage === 'undefined' ? undefined : localStorage)
  return {
    read: () => {
      try { return target?.getItem(LOCALE_PREFERENCE_KEY) ?? undefined } catch { return undefined }
    },
    write: (locale) => {
      try {
        if (locale === undefined) target?.removeItem(LOCALE_PREFERENCE_KEY)
        else target?.setItem(LOCALE_PREFERENCE_KEY, locale)
      } catch { /* 隐私模式等场景下静默降级为会话内偏好 */ }
    },
  }
}

/** `zh-Hant-HK` → ['zh-Hant-HK', 'zh-Hant', 'zh']：按语言子标签逐级回退（规范 §2）。 */
export function localeCandidates(locale: string): string[] {
  const parts = locale.split('-')
  const candidates: string[] = []
  for (let index = parts.length; index > 0; index -= 1) candidates.push(parts.slice(0, index).join('-'))
  return candidates
}

/** 在已注册语言包里找最近可用的 locale；找不到返回 `DEFAULT_LOCALE`。 */
export function resolveAvailableLocale(requested: string, available: readonly string[]): string {
  const exact = available.find((item) => item.toLowerCase() === requested.toLowerCase())
  if (exact) return exact
  // 先按完整子标签逐级回退（zh-Hant-HK → zh-Hant → zh）……
  for (const candidate of localeCandidates(requested)) {
    const match = available.find((item) => item.toLowerCase() === candidate.toLowerCase())
    if (match) return match
  }
  // ……再按**主语言子标签**匹配（en-GB → en-US；这是"按语言子标签回退"的最后一跳）。
  const primary = requested.split('-')[0]?.toLowerCase()
  if (primary) {
    const match = available.find((item) => item.split('-')[0]?.toLowerCase() === primary)
    if (match) return match
  }
  return available.find((item) => item === DEFAULT_LOCALE) ?? available[0] ?? DEFAULT_LOCALE
}

/**
 * Locale 解析（规范 §2）：显式用户选择 → 宿主注入 → 浏览器 locale → 默认 `zh-CN`。
 * 每一步都按语言子标签回退到最近的已注册语言。
 */
export function resolveLocale(options: {
  stored?: string
  injected?: string
  browser?: string
  available: readonly string[]
}): string {
  for (const candidate of [options.stored, options.injected, options.browser]) {
    if (!candidate) continue
    const resolved = resolveAvailableLocale(candidate, options.available)
    if (resolved) return resolved
  }
  return resolveAvailableLocale(DEFAULT_LOCALE, options.available)
}

function readBrowserLocale(): string | undefined {
  const navigatorValue = (globalThis as { navigator?: { language?: string; languages?: readonly string[] } }).navigator
  return navigatorValue?.languages?.[0] ?? navigatorValue?.language
}

function lookup(messages: Readonly<Record<string, unknown>>, key: string): string | undefined {
  let current: unknown = messages
  for (const segment of key.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return typeof current === 'string' ? current : undefined
}

function interpolate(template: string, params: I18nParams | undefined): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match)
}

export interface MutableI18n extends I18n {
  /** 运行时切换 locale（用户显式选择，写偏好；不触碰文档/工具/History）。 */
  setLocale(locale: string, options?: { persist?: boolean }): void
  /** 注册（或懒加载）额外语言包；失败只上报诊断，不抛出。 */
  registerLocale(bundle: LocaleBundle): void
  loadLocale(locale: string, loader: () => Promise<LocaleBundle>): Promise<void>
  /** 宿主注入 locale（不写用户偏好）。 */
  setInjectedLocale(locale: string | undefined): void
}

export function createI18n(options: I18nOptions = {}): MutableI18n {
  const storage = options.storage ?? createBrowserLocaleStorage()
  const strict = options.strict ?? defaultStrict()
  const bundles = new Map<string, LocaleBundle>()
  const diagnostics: I18nDiagnostic[] = []
  const reportedMissing = new Set<string>()

  const baseBundles = [...SUPPORTED_LOCALES.map((locale) => registeredBase[locale]), ...(options.bundles ?? [])]
  for (const bundle of baseBundles) if (bundle) bundles.set(bundle.locale, bundle)
  if (bundles.size === 0) {
    // 显式失败：没有语言包时 t() 永远返回缺失键，宿主只会看到满屏 key。
    throw new Error('I18N_NO_BUNDLES: 没有可用的语言包；请从包入口导入（如 @jkin8010/canvasforge-editor/i18n 或 /react，它们注册基础语言包），或在 options.bundles 中显式传入')
  }

  const available = (): string[] => [...bundles.keys()]
  const stored = storage.read()
  let injected = options.locale
  const initialRequest = resolveLocale({ stored, injected, browser: options.browserLocale ?? readBrowserLocale(), available: available() })
  let current = initialRequest

  const report = (diagnostic: I18nDiagnostic): void => {
    diagnostics.push(diagnostic)
    options.onDiagnostic?.(diagnostic)
  }

  const numberOf = (): Intl.NumberFormat => new Intl.NumberFormat(current)
  const dateOf = (optionsValue?: Intl.DateTimeFormatOptions): Intl.DateTimeFormat =>
    new Intl.DateTimeFormat(current, optionsValue)

  const i18n: MutableI18n = {
    get locale() { return current },
    get requestedLocale() { return initialRequest },
    get locales() { return available() },
    get diagnostics() { return diagnostics },

    t(key, params) {
      const chain = [current, ...localeCandidates(current).slice(1), DEFAULT_LOCALE, FALLBACK_LOCALE]
      for (const locale of chain) {
        const bundle = bundles.get(locale) ?? bundles.get(resolveAvailableLocale(locale, available()))
        const value = bundle ? lookup(bundle.messages, key) : undefined
        if (value !== undefined) return interpolate(value, params)
      }
      const message = `Missing i18n key "${key}" (locale ${current})`
      if (!reportedMissing.has(key)) {
        reportedMissing.add(key)
        report({ kind: 'missing-key', locale: current, key, message })
      }
      // 绝不显示裸 key：严格模式抛错，生产回退到 key 的可读形式并已上报诊断。
      if (strict) throw new MissingI18nKeyError(key, current)
      return humanizeKey(key)
    },

    plural(key, count, params) {
      const category = new Intl.PluralRules(current).select(count)
      const withCount: I18nParams = { count, ...params }
      const candidates = [`${key}.${category}`, `${key}.other`, key]
      for (const candidate of candidates) {
        const chain = [current, ...localeCandidates(current).slice(1), DEFAULT_LOCALE, FALLBACK_LOCALE]
        for (const locale of chain) {
          const bundle = bundles.get(locale) ?? bundles.get(resolveAvailableLocale(locale, available()))
          const value = bundle ? lookup(bundle.messages, candidate) : undefined
          if (value !== undefined) return interpolate(value, withCount)
        }
      }
      return i18n.t(key, withCount)
    },

    formatNumber(value, formatOptions) {
      return formatOptions ? new Intl.NumberFormat(current, formatOptions).format(value) : numberOf().format(value)
    },
    formatDate(value, formatOptions) {
      return dateOf(formatOptions).format(value)
    },
    formatRelativeTime(value, unit) {
      return new Intl.RelativeTimeFormat(current, { numeric: 'auto' }).format(value, unit)
    },

    setLocale(locale, setOptions) {
      const resolved = resolveAvailableLocale(locale, available())
      if (resolved === current) return
      current = resolved
      if (setOptions?.persist !== false) storage.write(resolved)
    },
    setInjectedLocale(locale) {
      injected = locale
      if (!storage.read() && locale) current = resolveAvailableLocale(locale, available())
    },
    registerLocale(bundle) {
      bundles.set(bundle.locale, bundle)
    },
    async loadLocale(locale, loader) {
      if (bundles.has(locale)) return
      try {
        const bundle = await loader()
        bundles.set(bundle.locale, bundle)
        if (!storage.read() && resolveAvailableLocale(injected ?? locale, available()) === bundle.locale) current = bundle.locale
      } catch (error) {
        report({
          kind: 'locale-load-failed',
          locale,
          message: `Failed to load locale bundle "${locale}": ${error instanceof Error ? error.message : String(error)}`,
        })
      }
    },
  }

  return i18n
}

/** key 的人类可读兜底（仅生产回退路径使用，绝不把裸 key 给用户）。 */
function humanizeKey(key: string): string {
  const leaf = key.split('.').pop() ?? key
  const spaced = leaf.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** 由 `bundles/index.ts` 注入基础语言包，避免 service ↔ bundles 的循环依赖。 */
export const registeredBase: Record<string, LocaleBundle | undefined> = {}

export function registerBaseBundle(bundle: LocaleBundle): void {
  registeredBase[bundle.locale] = bundle
}
