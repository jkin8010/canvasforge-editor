/**
 * MCP-SRV-01 / M1：Headless 文档会话。
 *
 * 目标：在**无浏览器**的 Node 环境里打开、修改、撤销、保存一份 EditorDocument，
 * 为后续 MCP 服务端（stdio / HTTP）提供与 UI 无关的会话内核。
 *
 * 设计约束：
 * 1. 只依赖 core：不引入 react、engine、DOM；会话可在 node 直接实例化。
 * 2. 补丁即事务：一次 applyPatches 是一个撤销单元，与 UI 的 History 语义一致。
 * 3. 失败不改状态：补丁非法时抛错，文档、撤销栈、revision 都保持原样。
 * 4. revision 单调：每次成功应用 +1，供 MCP 侧做 stale 校验。
 */

import { readFile, writeFile } from 'node:fs/promises'

import { createEmptyDocument, type EditorDocument } from '../core/index.js'
import type { DocumentPatch } from '../engine/types.js'
import { applyDocumentPatches } from '../core/document/apply-document-patches.js'
import { readProjectDocument } from '../core/project/project-reader.js'
import { createProjectWriter } from '../core/project/project-writer.js'
import type { WorkspaceGuard } from './workspace.js'

export interface HeadlessSessionOpenOptions {
  readonly width?: number
  readonly height?: number
  readonly background?: string
  readonly manifest?: string
  readonly historyLimit?: number
}

export interface ApplyResult {
  readonly revision: number
  readonly changed: boolean
}

const DEFAULT_HISTORY_LIMIT = 100

export class HeadlessEditorSession {
  private doc: EditorDocument
  private readonly past: EditorDocument[] = []
  private readonly future: EditorDocument[] = []
  private rev: number
  private readonly historyLimit: number

  private constructor(doc: EditorDocument, revision: number, historyLimit: number) {
    this.doc = doc
    this.rev = revision
    this.historyLimit = Math.max(1, Math.floor(historyLimit))
  }

  static async open(options: HeadlessSessionOpenOptions = {}): Promise<HeadlessEditorSession> {
    const limit = options.historyLimit ?? DEFAULT_HISTORY_LIMIT
    if (options.manifest) {
      const doc = await readProjectDocument(options.manifest)
      return new HeadlessEditorSession(doc, 0, limit)
    }
    const doc = createEmptyDocument({
      id: 'headless-' + String(Date.now()),
      name: 'Headless',
      width: options.width ?? 512,
      height: options.height ?? 512,
      background: options.background ?? '#ffffff',
    })
    return new HeadlessEditorSession(doc, 0, limit)
  }

  get document(): EditorDocument {
    return this.doc
  }

  get revision(): number {
    return this.rev
  }

  get canUndo(): boolean {
    return this.past.length > 0
  }

  get canRedo(): boolean {
    return this.future.length > 0
  }

  applyPatches(patches: readonly DocumentPatch[], expectedRevision?: number): ApplyResult {
    if (patches.length === 0) return { revision: this.rev, changed: false }
    if (expectedRevision !== undefined && expectedRevision !== this.rev) {
      throw new Error('STALE_REVISION: expected ' + expectedRevision + ', actual ' + this.rev)
    }
    const next = applyDocumentPatches(this.doc, patches)
    this.past.push(this.doc)
    if (this.past.length > this.historyLimit) this.past.shift()
    this.future.length = 0
    this.doc = next
    this.rev += 1
    return { revision: this.rev, changed: true }
  }

  undo(): ApplyResult {
    const previous = this.past.pop()
    if (!previous) return { revision: this.rev, changed: false }
    this.future.push(this.doc)
    this.doc = previous
    this.rev += 1
    return { revision: this.rev, changed: true }
  }

  redo(): ApplyResult {
    const next = this.future.pop()
    if (!next) return { revision: this.rev, changed: false }
    this.past.push(this.doc)
    this.doc = next
    this.rev += 1
    return { revision: this.rev, changed: true }
  }

  async serialize(): Promise<string> {
    const blob = await createProjectWriter().write({ document: this.doc })
    return blob.text()
  }

  /** 从工作区内的工程文件打开。路径先经守卫校验，越界抛 WorkspaceEscapeError。 */
  static async openFromFile(
    guard: WorkspaceGuard,
    path: string,
    historyLimit?: number,
  ): Promise<HeadlessEditorSession> {
    const target = guard.resolve(path)
    const manifest = await readFile(target, 'utf8')
    const doc = await readProjectDocument(manifest)
    return new HeadlessEditorSession(doc, 0, historyLimit ?? DEFAULT_HISTORY_LIMIT)
  }

  /** 保存到工作区内的工程文件。 */
  async saveToFile(guard: WorkspaceGuard, path: string): Promise<{ path: string; bytes: number }> {
    const target = guard.resolve(path)
    const manifest = await this.serialize()
    await writeFile(target, manifest, 'utf8')
    return { path: target, bytes: manifest.length }
  }
}
