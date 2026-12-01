import { beforeEach, describe, expect, it } from 'vitest'

import { createEmptyDocument, type EditorDocument } from '../../../src/core/index.js'
import { findCandidate, listCandidates, resetDesignActionsForTests } from '../../../src/core/actions/types.js'
import { registerBuiltinDesignActions } from '../../../src/core/actions/builtin/index.js'

const TRANSFORM = {
  x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0,
  flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
}

function doc(): EditorDocument {
  return createEmptyDocument({ id: 'd', name: 'd', width: 200, height: 200, background: '#fff' })
}

function addText(document: EditorDocument, id: string, align: 'left' | 'center' | 'right' | 'justify'): void {
  document.rootLayerIds = [...document.rootLayerIds, id]
  document.layers[id] = {
    id, type: 'text', text: 'Hi', fontFamily: 'sans-serif', fontSize: 16, align,
    fill: { kind: 'solid', color: '#000' }, name: id, parentId: null,
    visible: true, locked: false, opacity: 1, blendMode: 'normal',
    size: { width: 60, height: 20 }, transform: { ...TRANSFORM },
  } as never
}

function addRect(document: EditorDocument, id: string): void {
  document.rootLayerIds = [...document.rootLayerIds, id]
  document.layers[id] = {
    id, type: 'shape', shape: 'rectangle', name: id, parentId: null,
    visible: true, locked: false, opacity: 1, blendMode: 'normal',
    size: { width: 10, height: 10 }, transform: { ...TRANSFORM },
    fill: { kind: 'solid', color: '#f00' },
  } as never
}

describe('set-text-align action', () => {
  beforeEach(() => {
    resetDesignActionsForTests()
    registerBuiltinDesignActions()
  })

  it('only appears when a text layer is selected', () => {
    const shapeDoc = doc()
    addRect(shapeDoc, 'r1')
    expect(listCandidates({ document: shapeDoc, selection: ['r1'] }).some((c) => c.kind === 'set-text-align')).toBe(false)

    const textDoc = doc()
    addText(textDoc, 't1', 'left')
    expect(listCandidates({ document: textDoc, selection: ['t1'] }).some((c) => c.kind === 'set-text-align')).toBe(true)
  })

  it('offers four alignments', () => {
    const document = doc()
    addText(document, 't1', 'left')
    const labels = listCandidates({ document, selection: ['t1'] })
      .filter((c) => c.kind === 'set-text-align')
      .map((c) => c.label)
    expect(labels).toEqual(['文本左对齐', '文本居中', '文本右对齐', '两端对齐'])
  })

  it('changes only the align field, never the transform', () => {
    const document = doc()
    addText(document, 't1', 'left')
    document.layers.t1!.transform.x = 42
    const context = { document, selection: ['t1'] }
    const patches = findCandidate(context, 'set-text-align', '文本居中')?.expand(context) ?? []
    expect(patches).toEqual([{ op: 'replace', path: ['layers', 't1', 'align'], value: 'center' }])
  })

  it('skips layers already using the target alignment', () => {
    const document = doc()
    addText(document, 't1', 'center')
    const context = { document, selection: ['t1'] }
    expect(findCandidate(context, 'set-text-align', '文本居中')?.expand(context)).toEqual([])
  })

  it('applies to text layers only inside a mixed selection', () => {
    const document = doc()
    addText(document, 't1', 'left')
    addRect(document, 'r1')
    const context = { document, selection: ['t1', 'r1'] }
    const patches = findCandidate(context, 'set-text-align', '文本右对齐')?.expand(context) ?? []
    expect(patches).toEqual([{ op: 'replace', path: ['layers', 't1', 'align'], value: 'right' }])
  })
})
