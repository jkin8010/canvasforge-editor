import { registerBaseBundle } from '../service.js'
import type { LocaleBundle } from '../types.js'
import { enUS } from './en-US.js'
import { zhCN } from './zh-CN.js'

/** 随应用发布的基础语言包（额外语言走 `registerLocale`/`loadLocale` 懒加载）。 */
export const BASE_LOCALE_BUNDLES: readonly LocaleBundle[] = [
  { locale: 'zh-CN', label: '简体中文', messages: zhCN },
  { locale: 'en-US', label: 'English', messages: enUS },
]

for (const bundle of BASE_LOCALE_BUNDLES) registerBaseBundle(bundle)

export { enUS, zhCN }
export type { enUS as EnUSMessages }
