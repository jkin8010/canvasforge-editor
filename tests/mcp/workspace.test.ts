// @vitest-environment node
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { createWorkspaceGuard, WorkspaceEscapeError } from '../../src/mcp/workspace.js'

function makeTree() {
  const base = mkdtempSync(join(tmpdir(), 'ws-'))
  const root = join(base, 'workspace')
  const outside = join(base, 'outside')
  mkdirSync(root)
  mkdirSync(outside)
  writeFileSync(join(root, 'project.json'), '{}')
  writeFileSync(join(outside, 'secret.json'), '{}')
  symlinkSync(outside, join(root, 'escape-link'))
  return { base, root, outside }
}

describe('createWorkspaceGuard', () => {
  it('resolves a relative path inside the workspace', () => {
    const { root } = makeTree()
    const guard = createWorkspaceGuard(root)
    expect(guard.resolve('project.json')).toBe(join(guard.root, 'project.json'))
  })

  it('resolves a nested path that does not exist yet', () => {
    const { root } = makeTree()
    const guard = createWorkspaceGuard(root)
    expect(guard.resolve('new-file.json')).toBe(join(guard.root, 'new-file.json'))
  })

  it('rejects parent traversal', () => {
    const { root } = makeTree()
    const guard = createWorkspaceGuard(root)
    expect(() => guard.resolve('../outside/secret.json')).toThrow(WorkspaceEscapeError)
  })

  it('rejects an absolute path outside the workspace', () => {
    const { root, outside } = makeTree()
    const guard = createWorkspaceGuard(root)
    expect(() => guard.resolve(join(outside, 'secret.json'))).toThrow(WorkspaceEscapeError)
  })

  it('rejects escape through a symlink', () => {
    const { root } = makeTree()
    const guard = createWorkspaceGuard(root)
    expect(() => guard.resolve('escape-link/secret.json')).toThrow(WorkspaceEscapeError)
  })

  it('rejects a symlinked file that points outside the workspace', () => {
    const { base, root } = makeTree()
    const outsideFile = join(base, 'outside', 'secret.json')
    symlinkSync(outsideFile, join(root, 'linked-secret.json'))
    const guard = createWorkspaceGuard(root)
    expect(() => guard.resolve('linked-secret.json')).toThrow(WorkspaceEscapeError)
  })

  it('accepts a symlinked file that stays inside the workspace', () => {
    const { root } = makeTree()
    symlinkSync(join(root, 'project.json'), join(root, 'project-link.json'))
    const guard = createWorkspaceGuard(root)
    expect(guard.resolve('project-link.json')).toBe(join(guard.root, 'project.json'))
  })

  it('rejects a dangling symlink that points outside the workspace', () => {
    const { base, root } = makeTree()
    symlinkSync(join(base, 'outside', 'not-created-yet.json'), join(root, 'dangling.json'))
    const guard = createWorkspaceGuard(root)
    expect(() => guard.resolve('dangling.json')).toThrow(WorkspaceEscapeError)
  })

  it('rejects a dangling link whose intermediate directory is itself a symlink outside', () => {
    const { base, root } = makeTree()
    symlinkSync(join(base, 'outside'), join(root, 'linkdir'))
    symlinkSync(join(root, 'linkdir', 'new-file.json'), join(root, 'hop.json'))
    const guard = createWorkspaceGuard(root)
    expect(() => guard.resolve('hop.json')).toThrow(WorkspaceEscapeError)
  })

  it('rejects a symlink chain whose tail does not exist yet', () => {
    const { base, root } = makeTree()
    symlinkSync(join(base, 'outside', 'missing.json'), join(root, 'b.json'))
    symlinkSync(join(root, 'b.json'), join(root, 'a.json'))
    const guard = createWorkspaceGuard(root)
    expect(() => guard.resolve('a.json')).toThrow(WorkspaceEscapeError)
  })

  it('rejects null bytes', () => {
    const { root } = makeTree()
    const guard = createWorkspaceGuard(root)
    expect(() => guard.resolve('a\0b')).toThrow(WorkspaceEscapeError)
  })
})
