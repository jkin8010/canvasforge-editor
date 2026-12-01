// @vitest-environment node
/**
 * M1 验收：在纯 Node 环境（无 DOM）跑通「新建 → 加图层 → 撤销 → 重做 → 保存 → 重开」。
 */

import { describe, expect, it } from 'vitest'

import type { EditorDocument } from '../../src/core/index.js'
import type { DocumentPatch } from '../../src/engine/types.js'
import { HeadlessEditorSession } from '../../src/mcp/session.js'

function rectLayer(id: string): EditorDocument['layers'][string] {
  return {
    id,
    type: 'shape',
    shape: 'rectangle',
    name: 'Rect',
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    size: { width: 20, height: 20 },
    transform: {
      x: 10, y: 10, scaleX: 1, scaleY: 1, rotation: 0,
      skewX: 0, skewY: 0, flipX: false, flipY: false,
      pivot: { x: 0.5, y: 0.5 },
    },
    fill: { kind: 'solid', color: '#ff0000' },
  } as EditorDocument['layers'][string]
}

function addLayerPatches(id: string): DocumentPatch[] {
  return [
    { op: 'add', path: ['layers', id], value: rectLayer(id) },
    { op: 'replace', path: ['rootLayerIds'], value: [id] },
  ]
}

describe('HeadlessEditorSession', () => {
  it('opens a blank document without touching DOM', async () => {
    const session = await HeadlessEditorSession.open({ width: 64, height: 48 })
    expect(session.document.canvas.width).toBe(64)
    expect(session.document.canvas.height).toBe(48)
    expect(session.revision).toBe(0)
    expect(session.canUndo).toBe(false)
  })

  it('applies patches and bumps revision', async () => {
    const session = await HeadlessEditorSession.open({ width: 64, height: 48 })
    const result = session.applyPatches(addLayerPatches('r1'))
    expect(result.changed).toBe(true)
    expect(result.revision).toBe(1)
    expect(session.document.rootLayerIds).toEqual(['r1'])
  })

  it('undoes and redoes a single transaction', async () => {
    const session = await HeadlessEditorSession.open()
    session.applyPatches(addLayerPatches('r1'))
    expect(session.undo().changed).toBe(true)
    expect(session.document.rootLayerIds).toEqual([])
    expect(session.canRedo).toBe(true)
    expect(session.redo().changed).toBe(true)
    expect(session.document.rootLayerIds).toEqual(['r1'])
  })

  it('drops redo stack after a new edit', async () => {
    const session = await HeadlessEditorSession.open()
    session.applyPatches(addLayerPatches('r1'))
    session.undo()
    expect(session.canRedo).toBe(true)
    session.applyPatches(addLayerPatches('r2'))
    expect(session.canRedo).toBe(false)
  })

  it('rejects stale revision without mutating state', async () => {
    const session = await HeadlessEditorSession.open()
    session.applyPatches(addLayerPatches('r1'))
    expect(() => session.applyPatches(addLayerPatches('r2'), 0)).toThrow(/STALE_REVISION/)
    expect(session.document.rootLayerIds).toEqual(['r1'])
    expect(session.revision).toBe(1)
  })

  it('keeps state intact when a patch is invalid', async () => {
    const session = await HeadlessEditorSession.open()
    const before = session.document
    expect(() =>
      session.applyPatches([{ op: 'replace', path: ['layers', 'missing', 'name'], value: 'x' }]),
    ).toThrow()
    expect(session.document).toBe(before)
    expect(session.revision).toBe(0)
    expect(session.canUndo).toBe(false)
  })

  it('serializes and reopens the same document', async () => {
    const session = await HeadlessEditorSession.open({ width: 64, height: 48 })
    session.applyPatches(addLayerPatches('r1'))
    const serialized = await session.serialize()
    expect(typeof serialized).toBe('string')
    const reopened = await HeadlessEditorSession.open({ manifest: serialized })
    expect(reopened.document.canvas.width).toBe(64)
    expect(reopened.document.rootLayerIds).toEqual(['r1'])
  })

  it('trims the undo stack to the configured limit', async () => {
    const session = await HeadlessEditorSession.open({ historyLimit: 2 })
    session.applyPatches(addLayerPatches('r1'))
    session.applyPatches(addLayerPatches('r2'))
    session.applyPatches(addLayerPatches('r3'))
    expect(session.undo().changed).toBe(true)
    expect(session.undo().changed).toBe(true)
    expect(session.undo().changed).toBe(false)
  })
})
