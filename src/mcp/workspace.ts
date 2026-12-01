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

import { existsSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve as resolvePath, sep } from 'node:path'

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
      // 目标自身也可能是符号链接：已存在时必须把它解析掉再判一次，
      // 否则 workspace 里的软链可以把读写带到工作区外。
      if (existsSync(target)) {
        const realTarget = realpathSync(target)
        if (!inside(realTarget)) throw new WorkspaceEscapeError(candidate, root)
        return realTarget
      }
      return target
    },
  }
}
