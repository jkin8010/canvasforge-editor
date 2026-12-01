/**
 * i18n 配置的**单一配置点**（I18N-01）。
 *
 * 默认语言按项目既有约定是简体中文；要翻转默认值只需改这里的 `DEFAULT_LOCALE` 一行。
 * 具体决策与替换点见 `src/i18n/README.md`（ADR）。
 */

/** 项目默认 locale（规范 §2：解析顺序的最后一步）。 */
export const DEFAULT_LOCALE = 'zh-CN' as const

/** 生产环境缺失 key 时的回退 locale（规范 §2）。 */
export const FALLBACK_LOCALE = 'en-US' as const

/** 随应用发布的基础语言包；额外语言通过 `registerLocale` 懒加载。 */
export const SUPPORTED_LOCALES = ['zh-CN', 'en-US'] as const

/** 语言偏好只落在 Editor/宿主偏好里，绝不写入图像文档（规范 §1）。 */
export const LOCALE_PREFERENCE_KEY = 'canvasforge.editor.locale'

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number]
