import { describe, expect, it, vi } from 'vitest'

import { AssetResolver } from '../../src/core/assets/asset-resolver.js'
import { getLocalAssetUrl, registerLocalAssetUrl, releaseLocalAssetUrl, resolveDocumentAssetUrl } from '../../src/core/assets/local-assets.js'
import { createEmptyDocument, type EditorDocument } from '../../src/core/index.js'
import type { CanvasforgeUnpackSuccess } from '../../src/core/project-io/types.js'
import { applyUnpackedProjectAsync, buildPackRequestAsync } from '../../src/react/project/project-document.js'
import { LocalAssetStore, formatAssetCacheMegabytes, type LocalAssetBackend, type LocalAssetRecord } from '../../src/react/assets/local-asset-store.js'

class MemoryBackend implements LocalAssetBackend {
  readonly records = new Map<string, LocalAssetRecord>()
  async put(record: LocalAssetRecord): Promise<void> { this.records.set(record.key, record) }
  async get(key: string): Promise<LocalAssetRecord | undefined> { return this.records.get(key) }
  async delete(key: string): Promise<void> { this.records.delete(key) }
  async has(key: string): Promise<boolean> { return this.records.has(key) }
  async keys(): Promise<string[]> { return [...this.records.keys()] }
  async clear(): Promise<void> { this.records.clear() }
}

function localDocument(key: string): EditorDocument {
  const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 10, height: 10, background: '#fff' })
  document.assets.local = { id: 'local', kind: 'image', mimeType: 'image/png', source: { kind: 'local', store: 'indexeddb', key, mimeType: 'image/png' }, width: 10, height: 10 }
  return document
}

function unpackResult(bytes: Uint8Array): CanvasforgeUnpackSuccess {
  return {
    ok: true,
    manifest: { format: 'canvasforge', containerVersion: 1, documentSchemaVersion: 1 },
    document: { id: 'opened', name: 'Opened', canvas: { width: 10, height: 10 }, assets: {}, layers: {}, rootLayerIds: [] },
    assets: [{ id: 'large', mimeType: 'image/png', bytesBase64: Buffer.from(bytes).toString('base64'), width: 10, height: 10 }],
    migrations: [],
    diagnostics: [],
    pluginData: {},
  } as unknown as CanvasforgeUnpackSuccess
}

describe('local asset resolution', () => {
  it('registers object URLs and resolves data/external/local sources', () => {
    registerLocalAssetUrl('key-1', 'blob:key-1')
    expect(getLocalAssetUrl('key-1')).toBe('blob:key-1')
    expect(resolveDocumentAssetUrl({ source: { kind: 'local', store: 'indexeddb', key: 'key-1' } })).toBe('blob:key-1')
    expect(resolveDocumentAssetUrl({ source: { kind: 'data', data: 'data:image/png;base64,AA==' } })).toBe('data:image/png;base64,AA==')
    expect(resolveDocumentAssetUrl({ source: { kind: 'external', url: 'https://example.test/a.png' } })).toBe('https://example.test/a.png')
    expect(resolveDocumentAssetUrl({ source: { kind: 'host', id: 'h' } })).toBeUndefined()
    releaseLocalAssetUrl('key-1')
    expect(getLocalAssetUrl('key-1')).toBeUndefined()
  })

  it('resolves local blobs through an injected AssetResolver loader', async () => {
    const resolver = new AssetResolver({ resolveLocalAsset: async (key) => new Blob([key], { type: 'image/png' }) })
    const resolved = await resolver.resolve({ id: 'a', kind: 'image', mimeType: 'image/png', source: { kind: 'local', store: 'indexeddb', key: 'abc' } })
    expect(await resolved.blob.text()).toBe('abc')
  })
})

describe('LocalAssetStore', () => {
  it('puts/dedupes/reads/deletes/usage/clears through a fake backend', async () => {
    const store = new LocalAssetStore(new MemoryBackend())
    const first = await store.put('key', new Blob(['hello'], { type: 'image/png' }), { mimeType: 'image/png' })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.byteSize).toBe(5)
    expect(first.objectUrl.startsWith('blob:')).toBe(true)
    const second = await store.put('key', new Blob(['hello'], { type: 'image/png' }), { mimeType: 'image/png' })
    expect(second.ok && second.deduplicated).toBe(true)
    expect(await store.has('key')).toMatchObject({ ok: true, value: true })
    const got = await store.get('key')
    expect(got.ok && await new Blob([got.record.data]).text()).toBe('hello')
    expect(await store.usage()).toMatchObject({ ok: true, keys: 1, bytes: 5 })
    expect(await store.listEntries()).toMatchObject({ ok: true, entries: [{ key: 'key', byteSize: 5, mimeType: 'image/png' }] })
    expect(formatAssetCacheMegabytes(2 * 1024 * 1024)).toBe('2.0 MB')
    expect(formatAssetCacheMegabytes(20 * 1024 * 1024)).toBe('20 MB')
    expect(await store.delete('key')).toEqual({ ok: true })
    expect(await store.has('key')).toMatchObject({ ok: true, value: false })
    expect(await store.clearAll()).toEqual({ ok: true })
  })

  it('returns structured write failures', async () => {
    const backend = new MemoryBackend()
    backend.put = vi.fn(async () => { throw new DOMException('quota', 'QuotaExceededError') })
    const store = new LocalAssetStore(backend)
    const result = await store.put('key', new Blob(['x']))
    expect(result).toMatchObject({ ok: false, error: { code: 'QUOTA_EXCEEDED' } })
  })
})

describe('project pack/open with local assets', () => {
  it('embeds local bytes while keeping the document local reference', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4])
    const result = await buildPackRequestAsync(localDocument('key'), undefined, undefined, new Date('2026-01-01T00:00:00Z'), {
      resolveLocalAsset: async () => new Blob([bytes], { type: 'image/png' }),
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.request.assets?.[0]?.bytesBase64).toBe(Buffer.from(bytes).toString('base64'))
    const json = JSON.stringify(result.request.document)
    expect(json).toContain('"kind":"local"')
    expect(json).not.toContain(Buffer.from(bytes).toString('base64'))
  })

  it('reports missing local bytes as MISSING_ASSET', async () => {
    const result = await buildPackRequestAsync(localDocument('missing'), undefined, undefined, new Date(), { resolveLocalAsset: async () => undefined })
    expect(result).toMatchObject({ ok: false, code: 'MISSING_ASSET' })
  })

  it('opens large assets into local sources and small ones as data URLs', async () => {
    const putLocalAsset = vi.fn(async () => ({ key: 'sha-large', byteSize: 8 }))
    const large = await applyUnpackedProjectAsync(unpackResult(new Uint8Array(8)), { threshold: 4, putLocalAsset })
    expect(large.ok).toBe(true)
    if (!large.ok) return
    expect(large.document.assets.large?.source).toMatchObject({ kind: 'local', store: 'indexeddb', key: 'sha-large' })
    const small = await applyUnpackedProjectAsync(unpackResult(new Uint8Array(2)), { threshold: 4, putLocalAsset })
    expect(small.ok).toBe(true)
    if (!small.ok) return
    expect(small.document.assets.large?.source.kind).toBe('data')
  })
})
