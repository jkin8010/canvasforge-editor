/**
 * MCP-SRV-01 / M3：工作区路径守卫。
 *
 * 目的：所有文件读写都必须落在启动时声明的 workspace 之内。
 *
 * 三个必须防住的逃逸面：
 * 1. `../` 相对穿越；
 * 2. 绝对路径直接指向外部；
 * 3. **符号链接穿过 workspace**（realpath 之后才判断，不能只看字面路径）。
 *
 * 设计取舍：允许写入尚不存在的文件（新建），所以对目标文件取 realpath 会失败，
 * 改为对**父目录**取 realpath，再拼上 basename —— 这样既支持新建，也不会被
 * 「父目录是符号链接」绕过。
 */

import { lstatSync, readlinkSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve as resolvePath, sep } from 'node:path'

export class WorkspaceEscapeError extends Error {
  readonly code = 'PATH_ESCAPE'
  constructor(readonly requested: string, readonly root: string) {
    super('PATH_ESCAPE: ' + requested + ' 不在工作区内 (' + root + ')')
  }
}

export interface WorkspaceGuard {
  readonly root: string
  /** 把用户传入的路径解析成工作区内的绝对路径；越界抛 WorkspaceEscapeError。 */
  resolve(candidate: string): string
}

const MAX_SYMLINK_HOPS = 32

/**
 * 逐跳解析符号链接（含悬空链接、链式软链、中间目录是软链的情形）。
 *
 * 只用 `realpathSync` 不够：目标不存在时它会抛 ENOENT，而悬空软链正是
 * 把写操作带到工作区外最省事的手法。这里每一跳先解析父目录再拼接末段，
 * 用跳数上限兜底防环；解析不出来时返回当前路径，由调用方做包含性判断。
 */
function resolveSymlinkChain(target: string, root: string): string {
  let current = target
  for (let hop = 0; hop < MAX_SYMLINK_HOPS; hop += 1) {
    const entry = lstatSync(current, { throwIfNoEntry: false })
    if (!entry) return current
    if (!entry.isSymbolicLink()) {
      try {
        return realpathSync(current)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        return current
      }
    }
    const raw = readlinkSync(current)
    const linked = resolvePath(isAbsolute(raw) ? raw : join(dirname(current), raw))
    const parent = dirname(linked)
    let realParent = parent
    try {
      realParent = realpathSync(parent)
    } catch (error) {
      // 只容忍「父目录不存在」（新建文件/悬空链）；EACCES、ENOTDIR、ELOOP 等
      // 必须失败关闭，否则守卫会放行一个内核会解析到别处的字面路径。
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      realParent = parent
    }
    current = join(realParent, basename(linked))
  }
  // 跳数耗尽说明链过深或成环：必须拒绝，不能返回未解析完的路径（失败开放）。
  throw new WorkspaceEscapeError(target, root)
}

export function createWorkspaceGuard(rootInput: string): WorkspaceGuard {
  if (!rootInput) throw new Error('WORKSPACE_REQUIRED: 需要 --workspace 参数')
  const root = realpathSync(resolvePath(rootInput))
  if (!statSync(root).isDirectory()) {
    throw new Error('WORKSPACE_NOT_DIRECTORY: ' + root)
  }

  function inside(target: string): boolean {
    return target === root || target.startsWith(root + sep)
  }

  return {
    root,
    resolve(candidate: string): string {
      if (!candidate || candidate.includes('\0')) {
        throw new WorkspaceEscapeError(candidate, root)
      }
      const absolute = isAbsolute(candidate) ? candidate : join(root, candidate)
      const normalized = resolvePath(absolute)
      const parent = resolvePath(join(normalized, '..'))
      const base = normalized.slice(parent.length + (parent.endsWith(sep) ? 0 : 1))

      // 父目录必须真实存在，便于 realpath 解析符号链接。
      const realParent = realpathSync(parent)
      const target = join(realParent, base)
      if (!inside(target)) throw new WorkspaceEscapeError(candidate, root)
      // 目标自身、以及它的中间目录都可能是符号链接（含悬空链接与链式软链）：
      // 逐跳解析后再判一次包含关系，否则写操作会被带到工作区外。
      const resolved = resolveSymlinkChain(target, root)
      if (!inside(resolved)) throw new WorkspaceEscapeError(candidate, root)
      return resolved
    },
  }
}
