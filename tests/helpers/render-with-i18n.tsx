import type { ReactElement, ReactNode } from 'react'

import { I18nProvider } from '../../src/i18n/index.js'
import { createMemoryLocaleStorage } from '../../src/i18n/index.js'

/**
 * 单元测试用的 i18n 包装（I18N-01）。
 *
 * 为什么需要：组件文案已全部走 `useI18n()`，没有 Provider 会直接抛错。测试里显式固定
 * locale 与 storage（空偏好），使解析结果**确定**且不受运行机器 `navigator.language` 影响；
 * 断言使用的语言与该测试原本校验的文案一致（英文组件断言用 `en-US`，断言中文现状的用 `zh-CN`）。
 */
export function withI18n(node: ReactNode, locale: 'zh-CN' | 'en-US' = 'en-US'): ReactElement {
  return (
    <I18nProvider locale={locale} browserLocale={locale} storage={createMemoryLocaleStorage()}>
      {node}
    </I18nProvider>
  )
}
