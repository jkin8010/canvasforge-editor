import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

import { createI18n, type MutableI18n } from './service.js'
import type { I18n, I18nOptions } from './types.js'

const I18nContext = createContext<I18n | undefined>(undefined)
const LocaleSwitchContext = createContext<((locale: string) => void) | undefined>(undefined)

export interface I18nProviderProps extends I18nOptions {
  children: ReactNode
  /** 直接注入一个服务实例（Playground/宿主共享同一实例时使用）。 */
  i18n?: I18n
  /** locale 变化时的回调（宿主持久化策略由宿主决定）。 */
  onLocaleChange?(locale: string): void
}

/**
 * i18n Provider。locale 优先级（规范 §2）：
 * 显式用户选择（偏好存储）→ 宿主注入 `locale` → 浏览器 locale → 默认 `zh-CN`。
 * 切换 locale 只改 Provider 状态，**不触碰**文档/工具/History/未提交草稿。
 */
export function I18nProvider({ children, i18n, onLocaleChange, ...options }: I18nProviderProps): ReactNode {
  // 只按"外部实例身份"重建：其余选项在创建服务时读取一次（本卡不做热更新 bundle）。
  const service = useMemo(
    () => (i18n as MutableI18n | undefined) ?? createI18n(options),
    [i18n], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const [locale, setLocale] = useState(service.locale)

  useEffect(() => {
    if (!options.locale) return
    service.setInjectedLocale(options.locale)
    setLocale(service.locale)
  }, [options.locale, service])

  /**
   * 无障碍（FIX-A11Y-01 / 规范 §2「无障碍标签必须跟随 locale 更新」）：
   * 让 `<html lang>` 跟随**解析后**的 locale，否则读屏会按错误语言朗读界面
   * （实测缺陷：界面已是 zh-CN，`document.documentElement.lang` 仍是 `en`）。
   *
   * 放在 Provider 而不是 Playground：产品 `EditorWorkspace` 内部也包了同一个 Provider，
   * 因此产品宿主同样受益；这里不硬编码任何语言，只写 `I18n.locale`（已按规范回退到可用 locale）。
   *
   * 嵌套 Provider（EditorWorkspace + Mask Editor 子会话）共享同一 locale，重复写入是幂等的；
   * 卸载时**只还原仍是我们写的那个值**，避免与同时存在的其它 Provider 互抢宿主原本的 `lang`。
   * RTL / `dir` 不在本卡范围（规范 §I18N-03 才要求）。
   */
  useEffect(() => {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    const previous = root.getAttribute('lang')
    root.setAttribute('lang', locale)
    return () => {
      if (root.getAttribute('lang') !== locale) return
      if (previous === null) root.removeAttribute('lang')
      else root.setAttribute('lang', previous)
    }
  }, [locale])

  const switchLocale = useCallback((next: string) => {
    service.setLocale(next)
    setLocale(service.locale)
    onLocaleChange?.(service.locale)
  }, [onLocaleChange, service])

  const value = useMemo<I18n>(() => ({
    get locale() { return locale },
    get requestedLocale() { return service.requestedLocale },
    get locales() { return service.locales },
    get diagnostics() { return service.diagnostics },
    t: (key, params) => service.t(key, params),
    plural: (key, count, params) => service.plural(key, count, params),
    formatNumber: (value, formatOptions) => service.formatNumber(value, formatOptions),
    formatDate: (value, formatOptions) => service.formatDate(value, formatOptions),
    formatRelativeTime: (value, unit) => service.formatRelativeTime(value, unit),
  }), [locale, service])

  return (
    <I18nContext.Provider value={value}>
      <LocaleSwitchContext.Provider value={switchLocale}>{children}</LocaleSwitchContext.Provider>
    </I18nContext.Provider>
  )
}

export function useI18n(): I18n {
  const value = useContext(I18nContext)
  if (!value) throw new Error('useI18n must be used inside an I18nProvider')
  return value
}

/** 可选读取（宿主未包 Provider 时不抛错，由调用方决定兜底）。 */
export function useI18nOptional(): I18n | undefined {
  return useContext(I18nContext)
}

/** 请求切换 locale（Playground 切换入口 / 宿主语言菜单）。 */
export function useLocaleSwitch(): (locale: string) => void {
  const value = useContext(LocaleSwitchContext)
  return value ?? (() => undefined)
}
