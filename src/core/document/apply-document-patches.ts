import type { EditorDocument } from './types.js'
import type { DocumentPatch, DocumentPathSegment } from '../../engine/types.js'

type MutableContainer = unknown[] | Record<string, unknown>

/**
 * 项目文件来自外部，patch 路径不可信：这几段能走到原型链上，把赋值落到
 * `Object.prototype`（`__proto__`）或构造函数上，等于给整个进程投毒。
 */
const FORBIDDEN_PATH_SEGMENTS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype'])

function assertSafeSegment(segment: DocumentPathSegment, path: readonly DocumentPathSegment[]): void {
  if (typeof segment === 'string' && FORBIDDEN_PATH_SEGMENTS.has(segment)) {
    throw new Error(`Forbidden patch path segment in: ${formatPath(path)}`)
  }
}

function formatPath(path: readonly DocumentPathSegment[]): string {
  return path.join('.')
}

function isContainer(value: unknown): value is MutableContainer {
  return value !== null && typeof value === 'object'
}

function applyPatch(document: EditorDocument, patch: DocumentPatch): void {
  if (patch.path.length === 0) throw new Error('Document patch path cannot be empty')
  let parent: unknown = document
  for (const segment of patch.path.slice(0, -1)) {
    assertSafeSegment(segment, patch.path)
    if (!isContainer(parent)) throw new Error(`Missing patch parent: ${formatPath(patch.path)}`)
    // 只走自有属性：继承来的键（含原型链）一律当作不存在。
    if (!Array.isArray(parent) && !Object.prototype.hasOwnProperty.call(parent, segment)) {
      throw new Error(`Missing patch parent: ${formatPath(patch.path)}`)
    }
    parent = Array.isArray(parent)
      ? parent[segment as number]
      : parent[segment as string]
  }
  if (!isContainer(parent)) throw new Error(`Missing patch parent: ${formatPath(patch.path)}`)
  const key = patch.path[patch.path.length - 1]!
  assertSafeSegment(key, patch.path)
  if (Array.isArray(parent)) {
    if (typeof key !== 'number' || key < 0 || !Number.isInteger(key)) {
      throw new Error(`Invalid array patch path: ${formatPath(patch.path)}`)
    }
    if (patch.op === 'add') {
      if (key > parent.length) throw new Error(`Cannot add at path: ${formatPath(patch.path)}`)
      parent.splice(key, 0, patch.value)
    } else if (key >= parent.length) {
      throw new Error(`Cannot ${patch.op} missing path: ${formatPath(patch.path)}`)
    } else if (patch.op === 'replace') parent[key] = patch.value
    else parent.splice(key, 1)
    return
  }
  if (typeof key !== 'string') throw new Error(`Invalid object patch path: ${formatPath(patch.path)}`)
  const exists = Object.prototype.hasOwnProperty.call(parent, key)
  if (patch.op !== 'add' && !exists) {
    throw new Error(`Cannot ${patch.op} missing path: ${formatPath(patch.path)}`)
  }
  parent[key] = patch.op === 'remove' ? undefined : patch.value
  if (patch.op === 'remove') delete parent[key]
}

export function applyDocumentPatches(
  document: EditorDocument,
  patches: readonly DocumentPatch[],
): EditorDocument {
  const next = structuredClone(document)
  for (const patch of patches) applyPatch(next, patch)
  return next
}
