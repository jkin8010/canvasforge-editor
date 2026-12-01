// @vitest-environment jsdom
// FIX-A11Y-01：`<html lang>` 必须跟随**解析后**的 locale（规范 §2「无障碍标签必须跟随 locale 更新」）。
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import React from 'react'

import { createMemoryLocaleStorage, I18nProvider, useLocaleSwitch } from '../../src/i18n/index.js'

/** 树内语言入口（宿主菜单/Playground 切换器都是这个形状）。 */
function LocaleSwitcher(): React.ReactNode {
  const switchLocale = useLocaleSwitch()
  return (
    <>
      <button type="button" onClick={() => switchLocale('zh-CN')}>to-zh</button>
      <button type="button" onClick={() => switchLocale('en-US')}>to-en</button>
    </>
  )
}

function renderProvider(props: Omit<React.ComponentProps<typeof I18nProvider>, 'children'>): ReturnType<typeof render> {
  return render(<I18nProvider {...props}><LocaleSwitcher /></I18nProvider>)
}

afterEach(() => {
  cleanup()
  document.documentElement.removeAttribute('lang')
})

describe('html lang follows the locale', () => {
  it('sets lang from the resolved locale on mount', () => {
    renderProvider({ locale: 'zh-CN', browserLocale: 'en-US', storage: createMemoryLocaleStorage() })
    expect(document.documentElement.lang).toBe('zh-CN')
  })

  it('follows a runtime switch, including switching back', () => {
    renderProvider({ locale: 'en-US', browserLocale: 'en-US', storage: createMemoryLocaleStorage() })
    expect(document.documentElement.lang).toBe('en-US')

    fireEvent.click(screen.getByRole('button', { name: 'to-zh' }))
    expect(document.documentElement.lang).toBe('zh-CN')

    fireEvent.click(screen.getByRole('button', { name: 'to-en' }))
    expect(document.documentElement.lang).toBe('en-US')
  })

  it('writes the resolved available locale, not the raw request', () => {
    // zh-Hant-HK 按语言子标签回退到 zh-CN：lang 必须是回退后的可用 locale。
    renderProvider({ locale: 'zh-Hant-HK', browserLocale: 'en-US', storage: createMemoryLocaleStorage() })
    expect(document.documentElement.lang).toBe('zh-CN')
  })

  it('lets the stored explicit choice decide lang over the host prop', () => {
    renderProvider({ locale: 'zh-CN', browserLocale: 'zh-CN', storage: createMemoryLocaleStorage('en-US') })
    expect(document.documentElement.lang).toBe('en-US')
  })

  it('falls back to the default locale when nothing matches', () => {
    renderProvider({ browserLocale: 'fr-FR', storage: createMemoryLocaleStorage() })
    expect(document.documentElement.lang).toBe('zh-CN')
  })

  it('restores the host lang on unmount while it is still ours', () => {
    document.documentElement.lang = 'fr'
    const view = renderProvider({ locale: 'zh-CN', browserLocale: 'fr-FR', storage: createMemoryLocaleStorage() })
    expect(document.documentElement.lang).toBe('zh-CN')

    view.unmount()
    expect(document.documentElement.lang).toBe('fr')
  })
})
