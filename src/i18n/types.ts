/** i18n 服务的最小对外接口（规范 §2：单一服务 + 类型化 `t`/格式化）。 */

export type I18nParams = Readonly<Record<string, string | number>>

export interface LocaleBundle {
  /** BCP-47 语言标签，例如 `zh-CN`。 */
  readonly locale: string
  /** 该语言包的命名空间数据（纯数据，不含可执行代码）。 */
  readonly messages: Readonly<Record<string, unknown>>
  /** 人类可读的语言名，用于切换入口。 */
  readonly label: string
}

export interface I18nDiagnostic {
  readonly kind: 'missing-key' | 'locale-load-failed'
  readonly locale: string
  readonly key?: string
  readonly message: string
}

export interface I18n {
  /** 当前生效的 locale（可能是请求 locale 的最近回退）。 */
  readonly locale: string
  /** 请求过的 locale（用户/宿主/浏览器协商结果）。 */
  readonly requestedLocale: string
  /** 已注册的 locale 列表（含懒加载完成的）。 */
  readonly locales: readonly string[]
  /** 查表 + 插值。dev/test 缺 key 抛错，生产回退 `en-US` 且绝不返回裸 key。 */
  t(key: string, params?: I18nParams): string
  /** 复数：按 `Intl.PluralRules` 选 `key.<category>`，缺失回退 `key.other`。 */
  plural(key: string, count: number, params?: I18nParams): string
  formatNumber(value: number, options?: Intl.NumberFormatOptions): string
  formatDate(value: Date | number, options?: Intl.DateTimeFormatOptions): string
  formatRelativeTime(value: number, unit: Intl.RelativeTimeFormatUnit): string
  /** 缺 key / 懒加载失败的记录，供诊断与 CI 门禁断言。 */
  readonly diagnostics: readonly I18nDiagnostic[]
}

export interface LocalePreferenceStorage {
  read(): string | undefined
  write(locale: string | undefined): void
}

export interface I18nOptions {
  /** 宿主注入的初始 locale（解析顺序第 2 步）。 */
  readonly locale?: string
  /** 显式用户选择（解析顺序第 1 步）；默认读浏览器 localStorage。 */
  readonly storage?: LocalePreferenceStorage
  /** 浏览器 locale 覆盖（测试用；默认读 `navigator.language`）。 */
  readonly browserLocale?: string
  /** 额外语言包（插件随包发布），默认只注册 zh-CN/en-US。 */
  readonly bundles?: readonly LocaleBundle[]
  /** 缺失 key 的诊断出口（生产回退时上报）。 */
  readonly onDiagnostic?: (diagnostic: I18nDiagnostic) => void
  /** 缺 key 是否抛错；默认 dev/test 抛错、生产回退。 */
  readonly strict?: boolean
}

/** 与源 bundle 形状一致（多/少 key 都编译期报错）。 */
export type MessageShape<T> = {
  readonly [K in keyof T]: T[K] extends string ? string : MessageShape<T[K]>
}
