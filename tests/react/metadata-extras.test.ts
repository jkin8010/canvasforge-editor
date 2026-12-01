import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import type { CanvasforgeUnpackSuccess } from '../../src/core/project-io/types.js'
import { applyUnpackedProject, buildPackRequest, normalizeProjectMetadata } from '../../src/react/project/project-document.js'
import { createPackPlan } from '../../src/react/project/project-stream.js'

function base64(value: string): string { return Buffer.from(value).toString('base64') }

function unpackResult(metadata?: Record<string, { bytesBase64: string; mimeType: string }>): CanvasforgeUnpackSuccess {
  return {
    ok: true,
    manifest: { format: 'canvasforge', containerVersion: 1, documentSchemaVersion: 1 },
    document: { id: 'doc', canvas: { width: 1, height: 1 }, layers: {}, rootLayerIds: [], assets: {}, metadata: { revision: 1 } },
    documentSchemaVersion: 1,
    assets: [],
    pluginData: {},
    metadata: metadata ?? {},
    migrations: [],
    diagnostics: [],
  } as unknown as CanvasforgeUnpackSuccess
}

describe('metadata extras roundtrip', () => {
  it('normalizes paths and rejects duplicate/unsafe metadata', () => {
    const normalized = normalizeProjectMetadata({
      'a.json': { bytesBase64: base64('{"a":1}'), mimeType: 'application/json' },
      'metadata/b.bin': { bytesBase64: base64('x'), mimeType: 'application/octet-stream' },
    })
    expect(normalized.ok).toBe(true)
    if (!normalized.ok) return
    expect(normalized.normalized.entries.map((entry) => entry.path)).toEqual(['metadata/a.json', 'metadata/b.bin'])
    expect(normalized.normalized.references['metadata/a.json']).toEqual({ byteSize: 7, mimeType: 'application/json' })
    const fallback = normalizeProjectMetadata({ 'fallback.bin': { bytesBase64: base64('x'), mimeType: '' } })
    expect(fallback.ok && fallback.normalized.references['metadata/fallback.bin']).toEqual({ byteSize: 1, mimeType: 'application/octet-stream' })
    expect(normalizeProjectMetadata({ 'metadata/a': { bytesBase64: base64('1'), mimeType: 'application/octet-stream' }, a: { bytesBase64: base64('2'), mimeType: 'application/octet-stream' } })).toMatchObject({ ok: false, code: 'DUPLICATE_METADATA' })
    expect(normalizeProjectMetadata({ '../evil': { bytesBase64: base64('1'), mimeType: 'application/octet-stream' } })).toMatchObject({ ok: false, code: 'INVALID_METADATA' })
  })

  it('writes metadata into one-shot pack requests and only when present', () => {
    const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 4, height: 4, background: '#fff' })
    const withMetadata = buildPackRequest(document, { metadata: { 'note.json': { bytesBase64: base64('{}'), mimeType: 'application/json' } } }, undefined)
    expect(withMetadata.ok).toBe(true)
    if (!withMetadata.ok) return
    expect(withMetadata.request.metadata).toEqual({ 'metadata/note.json': { bytesBase64: base64('{}'), mimeType: 'application/json' } })
    expect(withMetadata.request.manifest?.metadata).toEqual({ 'metadata/note.json': { byteSize: 2, mimeType: 'application/json' } })

    const without = buildPackRequest(document, undefined, undefined)
    expect(without.ok && without.request.metadata).toBeUndefined()
    expect(without.ok && without.request.manifest && 'metadata' in without.request.manifest).toBe(false)

    const missing = buildPackRequest(document, { manifest: { metadata: { 'metadata/ghost': { byteSize: 1 } } } }, undefined)
    expect(missing).toMatchObject({ ok: false, code: 'MISSING_METADATA' })
    expect(() => createPackPlan(document, { manifest: { metadata: { 'metadata/ghost': {} } } }, undefined)).toThrow('MISSING_METADATA')
  })

  it('preserves unpack metadata in extras but never on document assets', () => {
    const applied = applyUnpackedProject(unpackResult({ 'metadata/note.json': { bytesBase64: base64('{}'), mimeType: 'application/octet-stream' } }))
    expect(applied.ok).toBe(true)
    if (!applied.ok) return
    expect(applied.extras.metadata).toEqual({ 'metadata/note.json': { bytesBase64: base64('{}'), mimeType: 'application/octet-stream' } })
    expect((applied.document as unknown as { assets: Record<string, unknown> }).assets).toEqual({})
    const none = applyUnpackedProject(unpackResult())
    expect(none.ok && none.extras.metadata).toBeUndefined()
    const legacy = applyUnpackedProject(unpackResult({ 'metadata/old.bin': { bytesBase64: base64('x'), mimeType: undefined as unknown as string } }))
    expect(legacy.ok && legacy.extras.metadata?.['metadata/old.bin']?.mimeType).toBe('application/octet-stream')
  })
})
