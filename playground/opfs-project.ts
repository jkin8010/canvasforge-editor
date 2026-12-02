/**
 * CANVASFORGE-OPFS-01/OPFS-CLEAN-01：Playground 的 OPFS `.mopng` 文件写入/读取/列表/清理。
 * 生产默认保留 canvasforge-projects/ 下最近保存的文件；用户通过缓存管理手动清理。
 * 所有入口只操作 canvasforge-projects/，文件名校验禁止路径穿越。
 */
const DIRECTORY = 'canvasforge-projects'
const PROJECT_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.mopng$/

export type OpfsFailureCode = 'OPFS_UNSUPPORTED' | 'OPFS_FAILED' | 'INVALID_FILE_NAME'

export interface OpfsProjectEntry {
  readonly name: string
  readonly byteSize: number
  readonly lastModified: number
}

export type OpfsListResult =
  | { readonly ok: true; readonly entries: readonly OpfsProjectEntry[]; readonly totalBytes: number }
  | { readonly ok: false; readonly code: OpfsFailureCode }

export type OpfsOperationResult = { readonly ok: true } | { readonly ok: false; readonly code: OpfsFailureCode }

export interface OpfsProjectHandle {
  readonly fileName: string
  readonly tempFileName: string
  readonly handle: FileSystemFileHandle
  readonly writer: {
    write(chunk: Uint8Array): Promise<void>
    /** 关闭临时文件并原子移动到目标名；失败时绝不删除已有目标文件。 */
    close(): Promise<void>
    /** 放弃本次写入：只清理临时文件，保留已有目标文件（名字对齐 OpfsProjectWriter.abort）。 */
    abort(): Promise<void>
  }
}

export function opfsAvailable(): boolean {
  return typeof navigator !== 'undefined' && Boolean(navigator.storage?.getDirectory)
}

/** 只允许 canvasforge-projects/ 下的 `.mopng` basename；拒绝路径分隔符、点段和空名。 */
export function isSafeOpfsProjectFileName(name: string): boolean {
  if (!name || name === '.' || name === '..') return false
  if (name.includes('/') || name.includes('\\') || name.includes('\0')) return false
  if (name !== name.split(/[\\/]/).pop()) return false
  return PROJECT_FILE.test(name)
}

function safeProjectId(projectId: string): string {
  return projectId.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'project'
}

async function getProjectDirectory(create: boolean): Promise<FileSystemDirectoryHandle | undefined> {
  if (!opfsAvailable()) return undefined
  try {
    const root = await navigator.storage.getDirectory()
    return await root.getDirectoryHandle(DIRECTORY, { create })
  } catch {
    return undefined
  }
}

async function listFilesFrom(directory: FileSystemDirectoryHandle): Promise<readonly OpfsProjectEntry[]> {
  const entries: OpfsProjectEntry[] = []
  for await (const [name, handle] of directory as unknown as AsyncIterable<[string, FileSystemHandle]>) {
    if (handle.kind !== 'file' || !isSafeOpfsProjectFileName(name)) continue
    const file = await (handle as FileSystemFileHandle).getFile()
    entries.push({ name, byteSize: file.size, lastModified: file.lastModified })
  }
  return entries.sort((left, right) => right.lastModified - left.lastModified)
}

export async function listOpfsProjectFiles(directory?: FileSystemDirectoryHandle): Promise<OpfsListResult> {
  const target = directory ?? await getProjectDirectory(false)
  if (!target) return opfsAvailable() ? { ok: true, entries: [], totalBytes: 0 } : { ok: false, code: 'OPFS_UNSUPPORTED' }
  try {
    const entries = await listFilesFrom(target)
    return { ok: true, entries, totalBytes: entries.reduce((sum, entry) => sum + entry.byteSize, 0) }
  } catch {
    return { ok: false, code: 'OPFS_FAILED' }
  }
}

export async function estimateOpfsUsage(directory?: FileSystemDirectoryHandle): Promise<{ ok: true; bytes: number; count: number } | { ok: false; code: OpfsFailureCode }> {
  const listed = await listOpfsProjectFiles(directory)
  return listed.ok ? { ok: true, bytes: listed.totalBytes, count: listed.entries.length } : listed
}

/** 轻量探测：WebKit Playwright 可能暴露 getDirectory 但 createWritable 运行时失败。 */
export async function probeOpfsWritable(): Promise<boolean> {
  if (!opfsAvailable()) return false
  try {
    const directory = await getProjectDirectory(true)
    if (!directory) return false
    const probeName = '__canvasforge-opfs-probe.mopng'
    const handle = await directory.getFileHandle(probeName, { create: true })
    const stream = await handle.createWritable()
    await stream.write(new Uint8Array([1]))
    await stream.close()
    await directory.removeEntry(probeName)
    return true
  } catch {
    return false
  }
}

export async function openOpfsProjectWriter(projectId: string, options: { readonly failWriteAt?: number } = {}, injectedDirectory?: FileSystemDirectoryHandle): Promise<OpfsProjectHandle | undefined> {
  const directory = injectedDirectory ?? await getProjectDirectory(true)
  if (!directory) return undefined
  const fileName = `${safeProjectId(projectId)}.mopng`
  // 先写同目录临时文件，成功关闭后再 move 到目标名；失败只清理临时文件。
  // 这样覆盖已有工程时，写入/关闭失败不会把旧的有效文件删掉。
  const tempFileName = `.${fileName}.${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}.tmp`
  const handle = await directory.getFileHandle(tempFileName, { create: true })
  const stream = await handle.createWritable()
  let writes = 0
  let open = true
  return {
    fileName,
    tempFileName,
    handle,
    writer: {
      async write(chunk) {
        if (!open) throw new Error('OPFS_WRITE_CLOSED')
        writes += 1
        if (options.failWriteAt !== undefined && writes >= options.failWriteAt) throw new Error('OPFS_WRITE_FAILED')
        await stream.write(chunk as unknown as BufferSource)
      },
      async close() {
        if (!open) throw new Error('OPFS_WRITE_CLOSED')
        open = false
        await stream.close()
        const file = await handle.getFile()
        if (file.size <= 0) throw new Error('OPFS_EMPTY_FILE')
        const movable = handle as FileSystemFileHandle & {
          move?: (directory: FileSystemDirectoryHandle, name: string) => Promise<void>
        }
        if (typeof movable.move !== 'function') throw new Error('OPFS_REPLACE_UNSUPPORTED')
        // 覆盖已有文件时先备份旧目标，再换入新文件；任一步失败都保留/回滚旧文件。
        let backupName: string | undefined
        try {
          await directory.getFileHandle(fileName)
          backupName = `.${fileName}.${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}.bak`
          await (await directory.getFileHandle(fileName) as FileSystemFileHandle & {
            move?: (directory: FileSystemDirectoryHandle, name: string) => Promise<void>
          }).move?.(directory, backupName)
        } catch {
          backupName = undefined
        }
        try {
          await movable.move(directory, fileName)
        } catch (error) {
          if (backupName) {
            try {
              await (await directory.getFileHandle(backupName) as FileSystemFileHandle & {
                move?: (directory: FileSystemDirectoryHandle, name: string) => Promise<void>
              }).move?.(directory, fileName)
            } catch { /* keep backup for recovery */ }
          }
          throw error
        }
        if (backupName) {
          try { await directory.removeEntry(backupName) } catch { /* best effort */ }
        }
      },
      // 名字要对齐库里的 OpfsProjectWriter.abort()：写到一半放弃并清理临时文件。
      async abort() {
        open = false
        try { await stream.abort() } catch { /* already closed */ }
        try { await directory.removeEntry(tempFileName) } catch { /* already gone */ }
      },
    },
  }
}

export async function deleteOpfsProjectFile(fileName: string, directory?: FileSystemDirectoryHandle): Promise<OpfsOperationResult> {
  if (!isSafeOpfsProjectFileName(fileName)) return { ok: false, code: 'INVALID_FILE_NAME' }
  const target = directory ?? await getProjectDirectory(false)
  if (!target) return { ok: false, code: opfsAvailable() ? 'OPFS_FAILED' : 'OPFS_UNSUPPORTED' }
  try {
    await target.removeEntry(fileName)
    return { ok: true }
  } catch {
    return { ok: false, code: 'OPFS_FAILED' }
  }
}

export async function clearOpfsProjectFiles(directory?: FileSystemDirectoryHandle): Promise<OpfsOperationResult & { readonly removed: number }> {
  const target = directory ?? await getProjectDirectory(false)
  if (!target) return { ok: false, code: opfsAvailable() ? 'OPFS_FAILED' : 'OPFS_UNSUPPORTED', removed: 0 }
  try {
    const entries = await listFilesFrom(target)
    let removed = 0
    for (const entry of entries) {
      if (!isSafeOpfsProjectFileName(entry.name)) continue
      await target.removeEntry(entry.name)
      removed += 1
    }
    return { ok: true, removed }
  } catch {
    return { ok: false, code: 'OPFS_FAILED', removed: 0 }
  }
}

export async function readOpfsProjectFile(fileName?: string, directory?: FileSystemDirectoryHandle): Promise<{ fileName: string; byteSize: number; base64: string } | undefined> {
  const target = directory ?? await getProjectDirectory(false)
  if (!target) return undefined
  try {
    let name = fileName
    if (name && !isSafeOpfsProjectFileName(name)) return undefined
    if (!name) {
      const entries = await listFilesFrom(target)
      name = entries[0]?.name
    }
    if (!name) return undefined
    const handle = await target.getFileHandle(name)
    const file = await handle.getFile()
    const bytes = new Uint8Array(await file.arrayBuffer())
    let binary = ''
    for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
    return { fileName: file.name, byteSize: file.size, base64: btoa(binary) }
  } catch {
    return undefined
  }
}
