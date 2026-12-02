// 非 React 面只有 `./headless.js` 一份定义：本文件只在其上叠加 React 绑定，
// 新增的导出写进 headless，`/i18n` 与 `/react` 两条入口就不会各自漂移。
export * from './headless.js'

export { I18nProvider, useI18n, useI18nOptional, useLocaleSwitch } from './provider.js'
export type { I18nProviderProps } from './provider.js'
