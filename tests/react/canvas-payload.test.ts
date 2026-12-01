import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import {
  CANVAS_PAYLOAD_FORMAT,
  CANVAS_PAYLOAD_VERSION,
  isCanvasPayload,
  parseCanvasPayload,
  serializeCanvasPayload,
} from '../../src/react/project/canvas-payload.js'

/**
 * 画布的存储封装。
 *
 * 关键约束：旧数据（Fabric）**不是错误**，`parseCanvasPayload` 必须安静地返回
 * undefined，让宿主走 legacy 迁移；只有格式对但内容不对才算坏数据。
 */

const document = createEmptyDocument({ id: 'doc-1', name: '主图', width: 100, height: 80, background: '#ffffff' })

describe('canvas payload', () => {
  it('wraps a document with format and version', () => {
    const payload = serializeCanvasPayload(document)
    expect(payload).toMatchObject({ format: CANVAS_PAYLOAD_FORMAT, version: CANVAS_PAYLOAD_VERSION })
    expect(payload.document.id).toBe('doc-1')
  })

  it('round-trips a document', () => {
    expect(parseCanvasPayload(serializeCanvasPayload(document))).toEqual(document)
  })

  it('treats legacy data as "not a payload" instead of failing', () => {
    // Fabric 画布 JSON：没有 format 字段。
    expect(isCanvasPayload({ objects: [], background: '#fff' })).toBe(false)
    expect(parseCanvasPayload({ objects: [] })).toBeUndefined()
  })

  it('rejects damaged payloads', () => {
    expect(isCanvasPayload(null)).toBe(false)
    expect(isCanvasPayload('text')).toBe(false)
    expect(isCanvasPayload({ format: CANVAS_PAYLOAD_FORMAT })).toBe(false)
    expect(isCanvasPayload({ format: CANVAS_PAYLOAD_FORMAT, version: '1', document: {} })).toBe(false)
  })
})
