import { describe, expect, it, vi } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { createPackPlan, packProjectStreaming, packProjectStreamingToOpfs, OpfsStreamUnsupportedError, type StreamingPackBridge } from '../../src/react/project/project-stream.js'

function localDocument(): ReturnType<typeof createEmptyDocument> {
  const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 4, height: 4, background: '#fff' })
  document.assets.localA = { id: 'localA', kind: 'image', mimeType: 'image/png', source: { kind: 'local', store: 'indexeddb', key: 'keyA' }, width: 4, height: 4 } as never
  document.assets.localB = { id: 'localB', kind: 'image', mimeType: 'image/png', source: { kind: 'local', store: 'indexeddb', key: 'keyB' }, width: 4, height: 4 } as never
  document.assets.dataAsset = { id: 'dataAsset', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' } } as never
  document.rootLayerIds = ['a']
  document.layers.a = { id: 'a', type: 'image', name: 'A', parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 4, height: 4 }, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }, assetId: 'localA' } as never
  return document
}

function fakeStore(entries: readonly { key: string; data: ArrayBuffer }[]) {
  return {
    listEntries: vi.fn(async () => ({ ok: true as const, entries: entries.map((entry) => ({ key: entry.key, byteSize: entry.data.byteLength, mimeType: 'image/png', checksum: 'a'.repeat(64), updatedAt: 1 })) })),
    get: vi.fn(async (key: string) => {
      const entry = entries.find((item) => item.key === key)
      return entry ? { ok: true as const, record: { key, data: entry.data, byteSize: entry.data.byteLength, mimeType: 'image/png', checksum: 'a'.repeat(64), updatedAt: 1 } } : { ok: false as const, error: { code: 'NOT_FOUND' as const, message: 'missing' } }
    }),
  }
}

describe('createPackPlan / packProjectStreaming', () => {
  it('plans only local assets and keeps document JSON local', () => {
    const plan = createPackPlan(localDocument(), undefined, new Uint8Array([1, 2, 3]), new Date('2026-01-02T00:00:00Z'))
    expect(plan.assets.map((asset) => [asset.id, asset.path])).toEqual([
      ['localA', 'assets/original/localA.png'],
      ['localB', 'assets/original/localB.png'],
      ['dataAsset', 'assets/original/dataAsset.png'],
    ])
    expect(plan.manifest.format).toBe('canvasforge')
    expect(plan.manifest.preview).toBe('preview.png')
    expect(plan.metadataEntries).toEqual([])
    expect(JSON.stringify(plan.document)).toContain('"kind":"local"')
    expect(JSON.stringify(plan.document)).toContain('data:image/png;base64,AA==')
  })

  it('adds assets one at a time in plan order and finishes with binary bytes', async () => {
    const calls: string[] = []
    let finished = false
    const bridge: StreamingPackBridge = {
      beginPack: async (request) => {
        const manifest = (request as { manifest: { assets: { id: string; byteSize: number; checksum: { value: string } }[] } }).manifest
        expect(manifest.assets).toHaveLength(3)
        expect(manifest.assets[0]).toMatchObject({ id: 'localA', byteSize: 2, checksum: { algorithm: 'sha256', value: 'a'.repeat(64) } })
        expect(manifest.assets[2]).toMatchObject({ id: 'dataAsset', byteSize: 1 })
        calls.push('begin')
        return { sessionId: 7 }
      },
      addPackAsset: async (sessionId, path, bytes) => { expect(sessionId).toBe(7); calls.push(`${path}:${bytes.byteLength}`) },
      addPackEntry: async () => {},
      finishPack: async () => { finished = true; return new Uint8Array([9, 9]) },
      cancelPack: async () => {},
    }
    const store = fakeStore([
      { key: 'keyA', data: new Uint8Array([1, 2]).buffer },
      { key: 'keyB', data: new Uint8Array([3, 4, 5]).buffer },
    ])
    const plan = createPackPlan(localDocument(), undefined, undefined)
    const result = await packProjectStreaming(plan, { store: store as never, bridge })
    expect(calls).toEqual(['begin', 'assets/original/localA.png:2', 'assets/original/localB.png:3', 'assets/original/dataAsset.png:1'])
    expect(finished).toBe(true)
    expect(result.byteSize).toBe(2)
    expect(result.checksum).toMatch(/^[0-9a-f]{64}$/)
  })

  it('reports missing store entries and cancels the session on add failure', async () => {
    const plan = createPackPlan(localDocument(), undefined, undefined)
    const missingBridge: StreamingPackBridge = { beginPack: async () => ({ sessionId: 1 }), addPackAsset: async () => {}, addPackEntry: async () => {}, finishPack: async () => new Uint8Array(), cancelPack: async () => {} }
    const missingStore = fakeStore([{ key: 'keyA', data: new Uint8Array([1]).buffer }])
    await expect(packProjectStreaming(plan, { store: missingStore as never, bridge: missingBridge })).rejects.toThrow('MISSING_ASSET')

    const cancel = vi.fn(async () => {})
    const failingBridge: StreamingPackBridge = {
      beginPack: async () => ({ sessionId: 3 }),
      addPackAsset: async () => { throw new Error('ADD_FAILED') },
      addPackEntry: async () => {},
      finishPack: async () => new Uint8Array(),
      cancelPack: cancel,
    }
    const store = fakeStore([{ key: 'keyA', data: new Uint8Array([1]).buffer }, { key: 'keyB', data: new Uint8Array([2]).buffer }])
    await expect(packProjectStreaming(plan, { store: store as never, bridge: failingBridge })).rejects.toThrow('ADD_FAILED')
    expect(cancel).toHaveBeenCalledWith(3)
  })
  it('plans metadata entries with canonical paths and writes them before finish', async () => {
    const metadata = {
      'note.json': { bytesBase64: Buffer.from('{"a":1}').toString('base64'), mimeType: 'application/json' },
      'blob.bin': { bytesBase64: Buffer.from([1, 2, 3]).toString('base64'), mimeType: 'application/octet-stream' },
    }
    const plan = createPackPlan(localDocument(), { metadata }, undefined)
    expect(plan.metadataEntries.map((entry) => [entry.path, entry.bytes.byteLength, entry.mimeType])).toEqual([
      ['metadata/note.json', 7, 'application/json'],
      ['metadata/blob.bin', 3, 'application/octet-stream'],
    ])
    expect(plan.manifest.metadata).toMatchObject({ 'metadata/note.json': { byteSize: 7, mimeType: 'application/json' }, 'metadata/blob.bin': { byteSize: 3, mimeType: 'application/octet-stream' } })
    const calls: string[] = []
    const bridge: StreamingPackBridge = {
      beginPack: async () => ({ sessionId: 5 }),
      addPackAsset: async () => {},
      addPackEntry: async (_sessionId, path) => { calls.push(path) },
      finishPack: async () => new Uint8Array([1]),
      cancelPack: async () => {},
    }
    const store = fakeStore([{ key: 'keyA', data: new Uint8Array([1]).buffer }, { key: 'keyB', data: new Uint8Array([2]).buffer }])
    await packProjectStreaming(plan, { store: store as never, bridge })
    expect(calls).toEqual(['metadata/note.json', 'metadata/blob.bin'])
  })

  it('streams drain chunks into the OPFS writer in order and closes once', async () => {
    const plan = createPackPlan(localDocument(), undefined, new Uint8Array([1, 2, 3]), new Date('2026-01-02T00:00:00Z'))
    const chunks: number[][] = []
    let step = 0
    const bridge: StreamingPackBridge = {
      beginPack: async () => ({ sessionId: 9 }),
      addPackAsset: async () => {},
      addPackEntry: async () => {},
      finishPack: async () => new Uint8Array(),
      cancelPack: async () => {},
      drainPack: async () => new Uint8Array([++step]),
      finishPackDrained: async () => new Uint8Array([99]),
    }
    const writer = {
      write: vi.fn(async (chunk: Uint8Array) => { chunks.push([...chunk]) }),
      close: vi.fn(async () => {}),
      abort: vi.fn(async () => {}),
    }
    const result = await packProjectStreamingToOpfs(plan, { store: fakeStore([{ key: 'keyA', data: new Uint8Array([1]).buffer }, { key: 'keyB', data: new Uint8Array([2]).buffer }]) as never, bridge, writer })
    expect(chunks).toEqual([[1], [2], [3], [4], [99]])
    expect(result.entryCount).toBe(6)
    expect(result.byteSize).toBe(5)
    expect(writer.close).toHaveBeenCalledTimes(1)
    expect(writer.abort).not.toHaveBeenCalled()
  })

  it('aborts the writer and cancels the session when a drain/write fails', async () => {
    const plan = createPackPlan(localDocument(), undefined, undefined)
    const cancelPack = vi.fn(async () => {})
    const bridge: StreamingPackBridge = {
      beginPack: async () => ({ sessionId: 10 }),
      addPackAsset: async () => {},
      addPackEntry: async () => {},
      finishPack: async () => new Uint8Array(),
      cancelPack,
      drainPack: async () => new Uint8Array([1]),
      finishPackDrained: async () => new Uint8Array([2]),
    }
    const writer = {
      write: vi.fn(async () => { throw new Error('write failed') }),
      close: vi.fn(async () => {}),
      abort: vi.fn(async () => {}),
    }
    await expect(packProjectStreamingToOpfs(plan, { store: fakeStore([{ key: 'keyA', data: new Uint8Array([1]).buffer }, { key: 'keyB', data: new Uint8Array([2]).buffer }]) as never, bridge, writer })).rejects.toThrow('write failed')
    expect(cancelPack).toHaveBeenCalledTimes(1)
    expect(writer.abort).toHaveBeenCalledTimes(1)
  })

  it('reports OPFS_UNSUPPORTED when the bridge lacks drain ABI', async () => {
    const plan = createPackPlan(localDocument(), undefined, undefined)
    const bridge: StreamingPackBridge = {
      beginPack: async () => ({ sessionId: 11 }), addPackAsset: async () => {}, addPackEntry: async () => {}, finishPack: async () => new Uint8Array(), cancelPack: async () => {},
    }
    const writer = { write: vi.fn(async () => {}), close: vi.fn(async () => {}), abort: vi.fn(async () => {}) }
    await expect(packProjectStreamingToOpfs(plan, { store: fakeStore([{ key: 'keyA', data: new Uint8Array([1]).buffer }, { key: 'keyB', data: new Uint8Array([2]).buffer }]) as never, bridge, writer })).rejects.toBeInstanceOf(OpfsStreamUnsupportedError)
    expect(writer.write).not.toHaveBeenCalled()
  })

})
