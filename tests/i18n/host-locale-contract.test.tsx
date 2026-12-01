// @vitest-environment jsdom
// FIX-P2-3：宿主责任边界的契约测试（README §5）。
//
// 这里只钉**宿主面**的契约：provider 层的"用户显式选择 > 宿主注入"、`onLocaleChange` 的调用与参数、
// 以及宿主不传 storage 时的默认（浏览器 localStorage）。纯解析顺序/回退/懒加载等已由
// `tests/i18n/service.test.ts` 覆盖，不在这里重复。
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'

import {
  createMemoryLocaleStorage,
  I18nProvider,
  LOCALE_PREFERENCE_KEY,
  useI18n,
  useLocaleSwitch,
} from '../../src/i18n/index.js'

let probe: { locale: string; requestedLocale: string } | null = null

function LocaleProbe(): React.ReactNode {
  const i18n = useI18n()
  probe = { locale: i18n.locale, requestedLocale: i18n.requestedLocale }
  return null
}

/** 树内语言入口：宿主配方里的"宿主自己的菜单/设置项"就长这样（用 `useLocaleSwitch()`）。 */
function LocaleSwitcher({ to }: { to: string }): React.ReactNode {
  const switchLocale = useLocaleSwitch()
  return <button type="button" onClick={() => switchLocale(to)}>switch</button>
}

afterEach(() => {
  cleanup()
  probe = null
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('host locale contract', () => {
  it('lets the stored explicit choice win over the host locale prop', () => {
    // 宿主把 locale 设成 en-US，但用户已经显式选过 zh-CN ⇒ storage 胜出（规范 §2）。
    render(
      <I18nProvider locale="en-US" browserLocale="en-US" storage={createMemoryLocaleStorage('zh-CN')}>
        <LocaleProbe />
      </I18nProvider>,
    )
    expect(probe?.locale).toBe('zh-CN')
    expect(probe?.requestedLocale).toBe('zh-CN')
  })

  it('notifies the host once with the resolved locale and persists to the host storage', () => {
    const storage = createMemoryLocaleStorage('en-US')
    const onLocaleChange = vi.fn()
    render(
      <I18nProvider locale="en-US" browserLocale="en-US" storage={storage} onLocaleChange={onLocaleChange}>
        <LocaleProbe />
        <LocaleSwitcher to="zh-Hant-HK" />
      </I18nProvider>,
    )
    expect(probe?.locale).toBe('en-US')

    fireEvent.click(screen.getByRole('button', { name: 'switch' }))

    // 回调一次，参数是**解析后**的 locale（zh-Hant-HK 按语言子标签回退到 zh-CN），不是原始请求。
    expect(onLocaleChange).toHaveBeenCalledTimes(1)
    expect(onLocaleChange).toHaveBeenCalledWith('zh-CN')
    expect(probe?.locale).toBe('zh-CN')
    // 树内切换的写入落在**宿主提供**的存储上。
    expect(storage.read()).toBe('zh-CN')
  })

  it('uses the browser preference storage by default and writes only the locale key', () => {
    localStorage.setItem(LOCALE_PREFERENCE_KEY, 'zh-CN')
    render(
      <I18nProvider locale="en-US" browserLocale="en-US">
        <LocaleProbe />
        <LocaleSwitcher to="en-US" />
      </I18nProvider>,
    )
    // 未传 storage ⇒ 默认读浏览器 localStorage 里的 canvasforge.editor.locale；用户的显式选择仍然优先于 props。
    expect(probe?.locale).toBe('zh-CN')

    fireEvent.click(screen.getByRole('button', { name: 'switch' }))

    expect(localStorage.getItem(LOCALE_PREFERENCE_KEY)).toBe('en-US')
    // 语言偏好只写 Editor 偏好这一个 key：不落任何文档数据（规范 §1）。
    expect(Object.keys(localStorage)).toEqual([LOCALE_PREFERENCE_KEY])
  })

  it('writes nothing when the host drives the locale through props (verified Playground pattern)', () => {
    const storage = createMemoryLocaleStorage()
    const view = render(
      <I18nProvider locale="en-US" browserLocale="en-US" storage={storage}>
        <LocaleProbe />
      </I18nProvider>,
    )
    expect(probe?.locale).toBe('en-US')

    // 宿主改自己的 state 并重新传入 locale：受控写法，Editor 不写任何存储。
    view.rerender(
      <I18nProvider locale="zh-CN" browserLocale="en-US" storage={storage}>
        <LocaleProbe />
      </I18nProvider>,
    )
    expect(probe?.locale).toBe('zh-CN')
    expect(storage.read()).toBeUndefined()
  })
})
