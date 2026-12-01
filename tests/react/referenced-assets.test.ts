import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { LocalAssetStore, type LocalAssetBackend, type LocalAssetRecord } from '../../src/react/assets/local-asset-store.js'
import { collectReferencedAssetIds, collectReferencedAssetKeys, filterUnreferencedEntries, formatAssetUpdatedAt, shortAssetKey } from '../../src/react/assets/referenced-assets.js'

class MemoryBackend implements LocalAssetBackend {
  readonly records = new Map<string, LocalAssetRecord>()
  async put(record: LocalAssetRecord): Promise<void> { this.records.set(record.key, record) }
  async get(key: string): Promise<LocalAssetRecord | undefined> { return this.records.get(key) }
  async delete(key: string): Promise<void> { this.records.delete(key) }
  async has(key: string): Promise<boolean> { return this.records.has(key) }
  async keys(): Promise<string[]> { return [...this.records.keys()] }
  async clear(): Promise<void> { this.records.clear() }
}

function documentWithRefs() {
  const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 10, height: 10, background: '#fff' })
  document.assets.localImage = { id: 'localImage', kind: 'image', mimeType: 'image/png', source: { kind: 'local', store: 'indexeddb', key: 'key-image' } } as never
  document.assets.localMask = { id: 'localMask', kind: 'image', mimeType: 'image/png', source: { kind: 'local', store: 'indexeddb', key: 'key-mask' } } as never
  document.assets.localPattern = { id: 'localPattern', kind: 'image', mimeType: 'image/png', source: { kind: 'local', store: 'indexeddb', key: 'key-pattern' } } as never
  document.assets.orphan = { id: 'orphan', kind: 'image', mimeType: 'image/png', source: { kind: 'local', store: 'indexeddb', key: 'key-orphan' } } as never
  document.assets.unusedLocal = { id: 'unusedLocal', kind: 'image', mimeType: 'image/png', source: { kind: 'local', store: 'indexeddb', key: 'key-unused' } } as never
  document.assets.dataAsset = { id: 'dataAsset', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' } } as never
  const base = { parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 10, height: 10 }, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } } }
  document.layers.image = { ...base, id: 'image', type: 'image', name: 'Image', assetId: 'localImage', mask: { id: 'mask', enabled: true, inverted: false, assetId: 'localMask', originalAssetId: 'orphan' } } as never
  document.layers.shape = { ...base, id: 'shape', type: 'shape', name: 'Shape', shape: 'rectangle', fill: { kind: 'pattern', assetId: 'localPattern', repeat: 'repeat', offset: { x: 0, y: 0 } }, stroke: { kind: 'solid', color: '#000' } } as never
  document.layers.text = { ...base, id: 'text', type: 'text', name: 'Text', text: 'A', fontFamily: 'sans', fontSize: 12, align: 'left', fill: { kind: 'solid', color: '#000' } } as never
  document.rootLayerIds = ['image', 'shape', 'text']
  return document
}

describe('referenced local asset keys', () => {
  it('collects all document.assets local keys including unreferenced ones; excludes data assets', () => {
    const document = documentWithRefs()
    expect([...collectReferencedAssetIds(document)].sort()).toEqual(['localImage', 'localMask', 'localPattern', 'orphan'])
    expect([...collectReferencedAssetKeys(document)].sort()).toEqual(['key-image', 'key-mask', 'key-orphan', 'key-pattern', 'key-unused'])
  })

  it('keeps all document.assets local keys even when layers are removed (save-plan scope)', () => {
    const document = documentWithRefs()
    document.layers = {}
    document.rootLayerIds = []
    expect([...collectReferencedAssetKeys(document)].sort()).toEqual(['key-image', 'key-mask', 'key-orphan', 'key-pattern', 'key-unused'])
  })

  it('filters unreferenced entries and formats display values', () => {
    const entries = [
      { key: 'key-image', byteSize: 10, mimeType: 'image/png', updatedAt: 1 },
      { key: 'key-orphan', byteSize: 20, mimeType: 'image/png', updatedAt: 2 },
    ]
    const referenced = collectReferencedAssetKeys(documentWithRefs())
    expect(filterUnreferencedEntries(entries as never, referenced).map((entry) => entry.key)).toEqual([])
    expect(filterUnreferencedEntries(entries as never, new Set(['key-image'])).map((entry) => entry.key)).toEqual(['key-orphan'])
    expect(shortAssetKey('0123456789abcdef')).toBe('01234567…cdef')
    expect(formatAssetUpdatedAt(0)).toBe('—')
    expect(formatAssetUpdatedAt(Date.UTC(2026, 0, 2, 3, 4, 5))).toBe('2026-01-02 03:04:05')
  })
})

describe('deleteKeys safety', () => {
  it('deletes only unreferenced keys and reports skipped referenced keys', async () => {
    const store = new LocalAssetStore(new MemoryBackend())
    await store.put('referenced-key', new Blob(['a']))
    await store.put('orphan-key', new Blob(['b']))
    const result = await store.deleteKeys(['referenced-key', 'orphan-key', 'missing-key'], new Set(['referenced-key']))
    expect(result).toMatchObject({ ok: true, deleted: ['orphan-key'], skippedReferenced: ['referenced-key'] })
    expect((await store.listEntries())).toMatchObject({ ok: true, entries: [{ key: 'referenced-key' }] })
  })
})
