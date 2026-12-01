// FIX-P2-2：处理器错误的稳定 code 归类 + 本地化 key 覆盖（规范 §2）。
import { describe, expect, it } from 'vitest'

import { ImageProcessorError } from '../../src/processor/image-processor.js'
import {
  PROCESSOR_ERROR_CODES,
  ProcessorBoundaryError,
  classifyProcessorError,
  describeErrorChain,
  processorErrorKey,
} from '../../src/processor/error-codes.js'
import { createI18n, createMemoryLocaleStorage } from '../../src/i18n/index.js'

function i18nFor(locale: string) {
  return createI18n({ locale, browserLocale: locale, storage: createMemoryLocaleStorage(), strict: true })
}

describe('processor error classification', () => {
  it('maps ImageProcessorError codes without looking at the message', () => {
    expect(classifyProcessorError(new ImageProcessorError('NOT_INITIALIZED', 'Rust/WASM processor is not initialized')).code)
      .toBe('processor-unavailable')
    expect(classifyProcessorError(new ImageProcessorError('RUNTIME_ERROR', 'Rust/WASM processor rasterize failed')).code)
      .toBe('processing-failed')

    const unsupported = classifyProcessorError(new ImageProcessorError('UNSUPPORTED', 'Rust/WASM processor does not support mask-refine', { capability: 'mask-refine' }))
    expect(unsupported.code).toBe('operation-unsupported')
    expect(unsupported.params).toEqual({ capability: 'mask-refine' })
  })

  it('maps boundary errors and backend codes by their own code field', () => {
    expect(classifyProcessorError(new ProcessorBoundaryError('target-changed', 'Mask changed while refinement was running')).code)
      .toBe('target-changed')
    expect(classifyProcessorError(new ProcessorBoundaryError('mask-already-present', 'Layer already has a mask')).code)
      .toBe('mask-already-present')
    // 后端 facade（Rust/WASM bridge）自带 code：按 code 归类，而不是匹配英文消息。
    expect(classifyProcessorError(Object.assign(new Error('anything'), { code: 'WASM_ERROR' })).code).toBe('processing-failed')
    expect(classifyProcessorError(Object.assign(new Error('anything'), { code: 'DISPOSED' })).code).toBe('processor-unavailable')
    expect(classifyProcessorError(Object.assign(new Error('anything'), { code: 'INVALID_DOCUMENT' })).code).toBe('document-invalid')
  })

  it('never classifies by matching the English message', () => {
    // 同一句英文文案，但没有任何类型化 code ⇒ 只能是 unknown（证明没有消息匹配）。
    const bare = classifyProcessorError(new Error('Rust/WASM processor rasterize failed'))
    expect(bare.code).toBe('unknown')
    expect(bare.detail).toBe('Rust/WASM processor rasterize failed')

    // 反过来：message 完全不含英文错误特征，但 code 明确 ⇒ 按 code 归类。
    expect(classifyProcessorError(new ProcessorBoundaryError('target-changed', '网络中断')).code).toBe('target-changed')
  })

  it('keeps the raw internal chain as diagnostic detail only', () => {
    const cause = new Error('decoder rejected the image')
    const wrapped = new ImageProcessorError('RUNTIME_ERROR', 'Rust/WASM processor rasterize failed', { cause })
    expect(classifyProcessorError(wrapped).detail).toBe('Rust/WASM processor rasterize failed: decoder rejected the image')
    expect(describeErrorChain('plain string')).toBe('plain string')
  })

  it('resolves every code to a template in both base locales', () => {
    for (const code of PROCESSOR_ERROR_CODES) {
      for (const locale of ['zh-CN', 'en-US']) {
        const i18n = i18nFor(locale)
        const resolved = i18n.t(processorErrorKey(code))
        expect(resolved, `${code} @ ${locale}`).not.toBe('')
        expect(resolved).not.toContain('{')
      }
    }
    // 带 capability 的模板也要能解析且插值干净。
    for (const locale of ['zh-CN', 'en-US']) {
      const i18n = i18nFor(locale)
      const resolved = i18n.t(processorErrorKey('operation-unsupported', { capability: 'mask-refine' }), { capability: 'mask-refine' })
      expect(resolved).toContain('mask-refine')
      expect(resolved).not.toContain('{capability}')
    }
  })
})
