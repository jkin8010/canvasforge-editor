/**
 * Q20：`document.json.metadata.revision` 的写入/递增语义。
 *
 * 这些断言就是冻结条款本身，改动语义必须先改 Q20 决议，不能只改测试。
 */

import { describe, expect, it } from 'vitest'

import { createEmptyDocument, type EditorDocument } from '../../src/core/index.js'
import {
  MAX_DOCUMENT_REVISION,
  createRevisionedDocumentJson,
  nextDocumentRevision,
  readDocumentRevision,
} from '../../src/core/project-io/revision.js'

const SCHEMA = 1

/**
 * 构造测试文档。
 *
 * 注意：`createEmptyDocument` 默认已写入 `revision: 0`，所以"字段缺失"必须**显式删除**
 * 该字段来模拟旧文档，否则测的就不是 Q20 关心的那条路径。
 */
function doc(revision?: unknown): EditorDocument {
  const base = createEmptyDocument({ id: 'doc-q20', name: 'Q20', width: 100, height: 100 })
  if (revision === undefined) {
    const metadata = { ...base.metadata } as Record<string, unknown>
    delete metadata.revision
    return { ...base, metadata } as unknown as EditorDocument
  }
  return { ...base, metadata: { ...base.metadata, revision: revision as number } } as EditorDocument
}

describe('nextDocumentRevision', () => {
  it('initialises a document without a revision to 0 on first save', () => {
    const decision = nextDocumentRevision(doc())
    expect(decision).toEqual({ ok: true, revision: 0, initialized: true })
  })

  it('increments by one on each content-changing save', () => {
    expect(nextDocumentRevision(doc(0))).toEqual({ ok: true, revision: 1, initialized: false })
    expect(nextDocumentRevision(doc(41))).toEqual({ ok: true, revision: 42, initialized: false })
  })

  it('does not advance when the content did not change', () => {
    expect(nextDocumentRevision(doc(7), { contentChanged: false }))
      .toEqual({ ok: true, revision: 7, initialized: false })
  })

  it('still initialises to 0 when content is unchanged but the field is missing', () => {
    // 缺字段时无论内容是否变化，首次保存都要落一个可信基数。
    expect(nextDocumentRevision(doc(), { contentChanged: false }))
      .toEqual({ ok: true, revision: 0, initialized: true })
  })

  it('refuses to salvage an invalid revision instead of silently fixing it', () => {
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '3', null]) {
      const decision = nextDocumentRevision(doc(bad))
      expect(decision.ok, `revision ${String(bad)} must be rejected`).toBe(false)
      if (!decision.ok) expect(decision.code).toBe('INVALID_REVISION')
    }
  })

  it('stops at the safe-integer ceiling instead of losing precision', () => {
    expect(nextDocumentRevision(doc(MAX_DOCUMENT_REVISION)))
      .toEqual({ ok: true, revision: MAX_DOCUMENT_REVISION, initialized: false })
  })
})

describe('createRevisionedDocumentJson', () => {
  it('writes the revision into metadata and keeps the rest of the document', () => {
    const result = createRevisionedDocumentJson(doc(4), SCHEMA)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.revision).toBe(5)
    const metadata = (result.document as { metadata: Record<string, unknown> }).metadata
    expect(metadata.revision).toBe(5)
    expect(metadata.name).toBe('Q20')
    expect((result.document as { documentSchemaVersion: number }).documentSchemaVersion).toBe(SCHEMA)
  })

  it('does not mutate the input document', () => {
    const input = doc(2)
    createRevisionedDocumentJson(input, SCHEMA)
    expect(input.metadata.revision).toBe(2)
  })

  it('initialises a legacy document (no revision) to 0', () => {
    const result = createRevisionedDocumentJson(doc(), SCHEMA)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.revision).toBe(0)
  })

  it('fails closed on an invalid stored revision', () => {
    const result = createRevisionedDocumentJson(doc(-5), SCHEMA)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('INVALID_REVISION')
  })

  it('is deterministic: the same input twice yields the same revision', () => {
    // 保存路径必须可重放：不能因为"读了当前时间/随机数"而每次产出不同 revision。
    const first = createRevisionedDocumentJson(doc(9), SCHEMA)
    const second = createRevisionedDocumentJson(doc(9), SCHEMA)
    expect(first.ok && second.ok && first.revision).toBe(second.ok ? second.revision : null)
  })
})

describe('readDocumentRevision', () => {
  it('returns the stored number or undefined', () => {
    expect(readDocumentRevision(doc(3))).toBe(3)
    expect(readDocumentRevision(doc())).toBeUndefined()
  })
})