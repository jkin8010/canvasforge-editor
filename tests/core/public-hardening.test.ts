/**
 * 公开加固回归：两条来自对抗性审查（OCR baseline 审查，2026-12-01）的 critical 缺陷。
 *
 * 1. 文档 patch 的原型污染：项目 JSON 是外部输入，patch 路径若能走到 `__proto__`，
 *    赋值会落到 `Object.prototype`，等于给整个进程投毒。
 * 2. 渲染请求的背景色：`canvas.background` 是 `Paint` 对象而不是 CSS 字符串，
 *    直接喂给 `parseRenderColor` 会永远透明，导出图丢背景。
 */
import { afterEach, describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { applyDocumentPatches } from '../../src/core/document/apply-document-patches.js'
import { buildRenderRequest, parseRenderColor } from '../../src/core/render/render-request.js'
import type { Paint } from '../../src/core/document/types.js'
import type { DocumentPatch } from '../../src/engine/types.js'

function documentWithBackground(background: Paint) {
  const document = createEmptyDocument({
    id: 'doc-hardening',
    name: 'hardening',
    width: 4,
    height: 3,
    background: '#ffffff',
    now: '2026-12-01T00:00:00.000Z',
  })
  // 直接把画布背景换成待验证的 Paint（`createEmptyDocument` 只接受 CSS 字符串）。
  ;(document.canvas as { background: Paint }).background = background
  return document
}

describe('document patch path guard', () => {
  afterEach(() => {
    // 防御：任何用例意外污染原型都必须在本轮内被摘掉，避免污染后续用例。
    delete (Object.prototype as Record<string, unknown>).polluted
  })

  it('rejects prototype-walking segments instead of writing them', () => {
    const document = createEmptyDocument({
      id: 'doc-1', name: 'doc', width: 8, height: 8, background: '#ffffff', now: '2026-12-01T00:00:00.000Z',
    })
    const patches: DocumentPatch[] = [
      { op: 'add', path: ['__proto__', 'polluted'], value: 'yes' },
    ]
    expect(() => applyDocumentPatches(document, patches)).toThrow(/Forbidden patch path segment/)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('rejects constructor and prototype segments at any depth', () => {
    const document = createEmptyDocument({
      id: 'doc-1', name: 'doc', width: 8, height: 8, background: '#ffffff', now: '2026-12-01T00:00:00.000Z',
    })
    for (const segment of ['constructor', 'prototype']) {
      expect(() => applyDocumentPatches(document, [{ op: 'add', path: [segment, 'x'], value: 1 }]))
        .toThrow(/Forbidden patch path segment/)
    }
    expect(({} as Record<string, unknown>).x).toBeUndefined()
  })

  it('refuses to traverse inherited properties that are not own keys', () => {
    const document = createEmptyDocument({
      id: 'doc-1', name: 'doc', width: 8, height: 8, background: '#ffffff', now: '2026-12-01T00:00:00.000Z',
    })
    // `toString` 来自 Object.prototype，不是自有属性：必须当作不存在，而不是返回函数。
    expect(() => applyDocumentPatches(document, [{ op: 'replace', path: ['toString', 'x'], value: 1 }]))
      .toThrow()
  })

  it('still applies ordinary patches', () => {
    const document = createEmptyDocument({
      id: 'doc-1', name: 'doc', width: 8, height: 8, background: '#ffffff', now: '2026-12-01T00:00:00.000Z',
    })
    const next = applyDocumentPatches(document, [
      { op: 'replace', path: ['canvas', 'width'], value: 16 },
    ])
    expect(next.canvas.width).toBe(16)
    expect(document.canvas.width).toBe(8)
  })
})

describe('render request background', () => {
  it('keeps a solid canvas background instead of dropping it to transparent', () => {
    const document = documentWithBackground({ kind: 'solid', color: '#ff0000', opacity: 1 } as Paint)
    const result = buildRenderRequest(document as never)
    expect(result.unsupported).toEqual([])
    expect(result.request?.background).toEqual([255, 0, 0, 255])
  })

  it('honours paint opacity when converting the background', () => {
    const document = documentWithBackground({ kind: 'solid', color: '#ffffff', opacity: 0.5 } as Paint)
    expect(buildRenderRequest(document as never).request?.background).toEqual([255, 255, 255, 128])
  })

  it('falls back to transparent for non-solid backgrounds the renderer cannot draw', () => {
    const document = documentWithBackground({ kind: 'linear-gradient' } as Paint)
    expect(buildRenderRequest(document as never).request?.background).toEqual([0, 0, 0, 0])
  })

  it('keeps parseRenderColor strict for strings', () => {
    expect(parseRenderColor('#00ff0080')).toEqual([0, 255, 0, 128])
    expect(parseRenderColor({ kind: 'solid', color: '#ffffff' })).toEqual([0, 0, 0, 0])
  })
})