import { describe, expect, it } from 'vitest'

import {
  clearOpfsProjectFiles, deleteOpfsProjectFile, estimateOpfsUsage, isSafeOpfsProjectFileName, listOpfsProjectFiles, openOpfsProjectWriter,
} from '../../playground/opfs-project.js'

interface FakeFile { readonly data: Uint8Array; readonly lastModified: number; readonly kind: 'file' }

class FakeDirectory {
  readonly files = new Map<string, FakeFile>()
  removed: string[] = []
  async *[Symbol.asyncIterator](): AsyncIterableIterator<[string, { kind: 'file'; getFile(): Promise<{ name: string; size: number; lastModified: number }> }]> {
    for (const [name, file] of this.files) yield [name, { kind: 'file', getFile: async () => ({ name, size: file.data.byteLength, lastModified: file.lastModified }) }]
  }
  async getFileHandle(name: string): Promise<{ kind: 'file'; name: string; getFile(): Promise<{ name: string; size: number; lastModified: number }> }> {
    const file = this.files.get(name)
    if (!file) throw new Error('NOT_FOUND')
    return { kind: 'file', name, getFile: async () => ({ name, size: file.data.byteLength, lastModified: file.lastModified }) }
  }
  async removeEntry(name: string): Promise<void> {
    if (!this.files.delete(name)) throw new Error('NOT_FOUND')
    this.removed.push(name)
  }
}

function fake(entries: Record<string, { size: number; modified: number }>): FakeDirectory {
  const directory = new FakeDirectory()
  for (const [name, value] of Object.entries(entries)) {
    directory.files.set(name, { kind: 'file', data: new Uint8Array(value.size), lastModified: value.modified })
  }
  return directory
}

describe('OPFS project file names', () => {
  it('accepts only safe canvasforge-projects .canvasforge basenames', () => {
    expect(isSafeOpfsProjectFileName('doc.canvasforge')).toBe(true)
    expect(isSafeOpfsProjectFileName('a-b_c.1.canvasforge')).toBe(true)
    expect(isSafeOpfsProjectFileName('../evil.canvasforge')).toBe(false)
    expect(isSafeOpfsProjectFileName('/abs.canvasforge')).toBe(false)
    expect(isSafeOpfsProjectFileName('dir/doc.canvasforge')).toBe(false)
    expect(isSafeOpfsProjectFileName('..')).toBe(false)
    expect(isSafeOpfsProjectFileName('.canvasforge')).toBe(false)
    expect(isSafeOpfsProjectFileName('doc.png')).toBe(false)
  })
})

describe('OPFS project cache helpers', () => {
  it('lists files, total bytes and newest first', async () => {
    const directory = fake({ 'old.canvasforge': { size: 3, modified: 1 }, 'new.canvasforge': { size: 5, modified: 9 }, 'keep.txt': { size: 100, modified: 10 } })
    const listed = await listOpfsProjectFiles(directory as never)
    expect(listed).toEqual({ ok: true, entries: [{ name: 'new.canvasforge', byteSize: 5, lastModified: 9 }, { name: 'old.canvasforge', byteSize: 3, lastModified: 1 }], totalBytes: 8 })
    expect(await estimateOpfsUsage(directory as never)).toEqual({ ok: true, bytes: 8, count: 2 })
  })

  it('deletes one safe file and rejects traversal without touching files', async () => {
    const directory = fake({ 'a.canvasforge': { size: 1, modified: 1 }, 'b.canvasforge': { size: 2, modified: 2 } })
    expect(await deleteOpfsProjectFile('a.canvasforge', directory as never)).toEqual({ ok: true })
    expect(await deleteOpfsProjectFile('../b.canvasforge', directory as never)).toEqual({ ok: false, code: 'INVALID_FILE_NAME' })
    expect(directory.files.has('b.canvasforge')).toBe(true)
    expect(await deleteOpfsProjectFile('missing.canvasforge', directory as never)).toEqual({ ok: false, code: 'OPFS_FAILED' })
  })

  it('clears only .canvasforge files and reports removed count', async () => {
    const directory = fake({ 'a.canvasforge': { size: 1, modified: 1 }, 'b.canvasforge': { size: 2, modified: 2 }, 'keep.txt': { size: 3, modified: 3 } })
    expect(await clearOpfsProjectFiles(directory as never)).toEqual({ ok: true, removed: 2 })
    expect([...directory.files.keys()]).toEqual(['keep.txt'])
    expect(await clearOpfsProjectFiles(directory as never)).toEqual({ ok: true, removed: 0 })
  })

  it('returns an empty list for a missing directory only when OPFS is unavailable', async () => {
    const listed = await listOpfsProjectFiles(fake({}) as never)
    expect(listed).toEqual({ ok: true, entries: [], totalBytes: 0 })
  })
})

describe('OPFS atomic project replace', () => {
  class FakeHandle {
    constructor(private readonly directory: FakeAtomicDirectory, public name: string) {}
    async getFile() {
      const file = this.directory.files.get(this.name)
      if (!file) throw new Error('NOT_FOUND')
      return { name: this.name, size: file.data.byteLength, lastModified: file.lastModified }
    }
    async createWritable() {
      const name = this.name
      const directory = this.directory
      let buffer = new Uint8Array()
      let closed = false
      return {
        async write(chunk: Uint8Array) { buffer = new Uint8Array([...buffer, ...chunk]) },
        async close() {
          closed = true
          directory.files.set(name, { data: buffer, lastModified: Date.now() })
        },
        async abort() { if (!closed) directory.files.delete(name) },
      }
    }
    async move(destination: FakeAtomicDirectory, name: string) {
      const file = this.directory.files.get(this.name)
      if (!file) throw new Error('NOT_FOUND')
      if (destination.files.has(name)) throw new Error('DESTINATION_EXISTS')
      destination.files.set(name, file)
      this.directory.files.delete(this.name)
      this.name = name
    }
  }

  class FakeAtomicDirectory {
    readonly files = new Map<string, { data: Uint8Array; lastModified: number }>()
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (!this.files.has(name)) {
        if (!options?.create) throw new Error('NOT_FOUND')
        this.files.set(name, { data: new Uint8Array(), lastModified: Date.now() })
      }
      return new FakeHandle(this, name)
    }
    async removeEntry(name: string) {
      if (!this.files.delete(name)) throw new Error('NOT_FOUND')
    }
  }

  it('keeps the existing target file when overwriting fails', async () => {
    const directory = new FakeAtomicDirectory()
    directory.files.set('doc.canvasforge', { data: new Uint8Array([9, 8, 7]), lastModified: 1 })
    const opened = await openOpfsProjectWriter('doc', { failWriteAt: 1 }, directory as never)
    expect(opened).toBeDefined()
    await expect(opened!.writer.write(new Uint8Array([1, 2, 3]))).rejects.toThrow('OPFS_WRITE_FAILED')
    await opened!.writer.discard()
    expect(directory.files.get('doc.canvasforge')?.data).toEqual(new Uint8Array([9, 8, 7]))
    expect([...directory.files.keys()]).toEqual(['doc.canvasforge'])
  })

  it('replaces the target only after a successful close', async () => {
    const directory = new FakeAtomicDirectory()
    directory.files.set('doc.canvasforge', { data: new Uint8Array([9]), lastModified: 1 })
    const opened = await openOpfsProjectWriter('doc', {}, directory as never)
    await opened!.writer.write(new Uint8Array([1, 2, 3]))
    await opened!.writer.close()
    expect(directory.files.get('doc.canvasforge')?.data).toEqual(new Uint8Array([1, 2, 3]))
    expect([...directory.files.keys()]).toEqual(['doc.canvasforge'])
  })
})
