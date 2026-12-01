import { beforeEach, describe, expect, it } from 'vitest'

import { createEmptyDocument, type EditorDocument } from '../../../src/core/index.js'
import { findCandidate, listCandidates, resetDesignActionsForTests } from '../../../src/core/actions/types.js'
import { registerBuiltinDesignActions } from '../../../src/core/actions/builtin/index.js'
import { fontWeightOf } from '../../../src/core/document/types.js'

const TRANSFORM = {
  x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0,
  flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
}

function doc(): EditorDocument {
  return createEmptyDocument({ id: 'd', name: 'd', width: 200, height: 200, background: '#fff' })
}

function addText(document: EditorDocument, id: string, fontWeight?: number): void {
  document.rootLayerIds = [...document.rootLayerIds, id]
  document.layers[id] = {
    id, type: 'text', text: 'Hi', fontFamily: 'sans-serif', fontSize: 16, align: 'left',
    ...(fontWeight === undefined ? {} : { fontWeight }),
    fill: { kind: 'solid', color: '#000' }, name: id, parentId: null,
    visible: true, locked: false, opacity: 1, blendMode: 'normal',
    size: { width: 60, height: 20 }, transform: { ...TRANSFORM },
  } as never
}

describe('set-weight action', () => {
  beforeEach(() => {
    resetDesignActionsForTests()
    registerBuiltinDesignActions()
  })

  it('treats a missing fontWeight as 400', () => {
    const document = doc()
    addText(document, 't1')
    expect(fontWeightOf(document.layers.t1 as never)).toBe(400)
  })

  it('only appears for text layers', () => {
    const document = doc()
    addText(document, 't1')
    document.rootLayerIds = [...document.rootLayerIds, 'r1']
    document.layers.r1 = {
      id: 'r1', type: 'shape', shape: 'rectangle', name: 'r1', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'normal',
      size: { width: 10, height: 10 }, transform: { ...TRANSFORM },
      fill: { kind: 'solid', color: '#f00' },
    } as never
    expect(listCandidates({ document, selection: ['r1'] }).some((c) => c.kind === 'set-weight')).toBe(false)
    expect(listCandidates({ document, selection: ['t1'] }).some((c) => c.kind === 'set-weight')).toBe(true)
  })

  it('offers regular and bold', () => {
    const document = doc()
    addText(document, 't1')
    const labels = listCandidates({ document, selection: ['t1'] })
      .filter((c) => c.kind === 'set-weight')
      .map((c) => c.label)
    expect(labels).toEqual(['常规字重', '加粗'])
  })

  it('writes the weight field when it changes', () => {
    const document = doc()
    addText(document, 't1')
    const context = { document, selection: ['t1'] }
    expect(findCandidate(context, 'set-weight', '加粗')?.expand(context)).toEqual([
      { op: 'replace', path: ['layers', 't1', 'fontWeight'], value: 700 },
    ])
  })

  it('skips layers already at the target weight', () => {
    const document = doc()
    addText(document, 't1', 400)
    const context = { document, selection: ['t1'] }
    // 缺省即 400，所以「常规字重」不产生补丁
    expect(findCandidate(context, 'set-weight', '常规字重')?.expand(context)).toEqual([])
  })
})
