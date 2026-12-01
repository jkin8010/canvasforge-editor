// @vitest-environment jsdom
// FIX-P2-2：统一的处理器错误呈现（主文案取 bundle key，原始英文只在"详情"次要位置）。
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import React from 'react'

import { enUS } from '../../src/i18n/bundles/en-US.js'
import { zhCN } from '../../src/i18n/bundles/zh-CN.js'
import { createI18n, createMemoryLocaleStorage } from '../../src/i18n/index.js'
import { PROCESSOR_ERROR_CODES, processorErrorKey } from '../../src/processor/error-codes.js'
import {
  ProcessorErrorContent,
  ProcessorErrorNotice,
  processorErrorNotice,
  withPanelMessage,
} from '../../src/react/components/processor-error-notice.js'
import { withI18n } from '../helpers/render-with-i18n.js'

const LOCALES = [
  { locale: 'en-US' as const, bundle: enUS },
  { locale: 'zh-CN' as const, bundle: zhCN },
]

/** 期望值从**语言包**取（经与实现相同的 code→key 映射），新增 code 自动纳入覆盖。 */
function expectedText(locale: string, code: (typeof PROCESSOR_ERROR_CODES)[number]): string {
  const i18n = createI18n({ locale, browserLocale: locale, storage: createMemoryLocaleStorage(), strict: true })
  return i18n.t(processorErrorKey(code))
}

const RAW_DETAIL = 'Rust/WASM processor rasterize failed: decoder rejected the image'

afterEach(() => cleanup())

describe('ProcessorErrorNotice', () => {
  it('renders every stable code from the active locale bundle', () => {
    for (const { locale } of LOCALES) {
      for (const code of PROCESSOR_ERROR_CODES) {
        cleanup()
        render(withI18n(<ProcessorErrorNotice notice={{ code }} />, locale))
        const alert = screen.getByRole('alert')
        expect(alert.getAttribute('data-canvasforge-error-code')).toBe(code)
        expect(alert.querySelector('.canvasforge-processor-error-message')?.textContent).toBe(expectedText(locale, code))
      }
    }
  })

  it('renders the same primary copy when embedded in a host owned container', () => {
    // Mask Editor 的页脚容器是双用途的（status/alert），因此它只借用内容部分。
    render(
      withI18n(
        <div className="canvasforge-mask-editor-message" role="alert" data-canvasforge-error-code="mask-save-conflict">
          <ProcessorErrorContent notice={{ code: 'mask-save-conflict', detail: RAW_DETAIL }} />
        </div>,
        'en-US',
      ),
    )
    const host = screen.getByRole('alert')
    expect(host.getAttribute('data-canvasforge-error-code')).toBe('mask-save-conflict')
    expect(host.querySelector('.canvasforge-processor-error-message')?.textContent)
      .toBe(enUS.editor.processorError.maskSaveConflict)
    expect(host.querySelector('.canvasforge-processor-error-detail')?.textContent).toContain(RAW_DETAIL)
  })

  it('interpolates the capability through the parameterised template', () => {
    render(withI18n(<ProcessorErrorNotice notice={{ code: 'operation-unsupported', params: { capability: 'mask-refine' } }} />, 'zh-CN'))
    const message = screen.getByRole('alert').querySelector('.canvasforge-processor-error-message')?.textContent
    expect(message).toContain('mask-refine')
    expect(message).not.toContain('{capability}')
  })

  it('never shows the raw internal message as the primary copy', () => {
    for (const { locale, bundle } of LOCALES) {
      cleanup()
      render(withI18n(<ProcessorErrorNotice notice={processorErrorNotice(new Error(RAW_DETAIL))} />, locale))
      const alert = screen.getByRole('alert')
      const message = alert.querySelector('.canvasforge-processor-error-message')?.textContent ?? ''
      // 主文案是本地化的兜底模板；原始英文只在折叠的"详情"里（诊断用）。
      expect(message).toBe(bundle.editor.processorError.unknown)
      expect(message).not.toContain('Rust/WASM')
      expect(alert.getAttribute('data-canvasforge-error-code')).toBe('unknown')
      expect(alert.querySelector('.canvasforge-processor-error-detail')?.textContent).toContain(RAW_DETAIL)
      expect(bundle.editor.processorError.detailLabel).toBeTruthy()
    }
  })

  it('renders panel level messages from their own key without inventing a processor code', () => {
    render(withI18n(<ProcessorErrorNotice notice={{ messageKey: 'panel.canvasforge.builtin.masks.error.interactionBusy' }} />, 'en-US'))
    const alert = screen.getByRole('alert')
    expect(alert.querySelector('.canvasforge-processor-error-message')?.textContent)
      .toBe(enUS.panel.canvasforge.builtin.masks.error.interactionBusy)
    // 面板级提示不是处理器错误码：没有 code，容器标注为 panel。
    expect(alert.getAttribute('data-canvasforge-error-code')).toBe('panel')
    expect(processorErrorKey('unknown')).toBe('editor.processorError.unknown')
  })

  it('keeps a panel message on top of a classified processor error', () => {
    const notice = withPanelMessage(processorErrorNotice(new Error(RAW_DETAIL)), 'panel.canvasforge.builtin.channels.refreshFailed')
    render(withI18n(<ProcessorErrorNotice notice={notice} />, 'en-US'))
    const alert = screen.getByRole('alert')
    expect(alert.querySelector('.canvasforge-processor-error-message')?.textContent)
      .toBe(enUS.panel.canvasforge.builtin.channels.refreshFailed)
    expect(alert.getAttribute('data-canvasforge-error-code')).toBe('unknown')
    expect(alert.querySelector('.canvasforge-processor-error-detail')?.textContent).toContain(RAW_DETAIL)
  })
})
