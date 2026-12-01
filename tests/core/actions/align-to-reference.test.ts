import { beforeEach, describe, expect, it } from 'vitest'

import { createEmptyDocument, type EditorDocument } from '../../../src/core/index.js'
import { findCandidate, listCandidates, resetDesignActionsForTests } from '../../../src/core/actions/types.js'
import { registerBuiltinDesignActions } from '../../../src/core/actions/builtin/index.js'

const TRANSFORM = {
  x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0,
  flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
}

function doc(): EditorDocument {
  return createEmptyDocument({ id: 'd', name: 'd', width: 400, height: 400, background: '#fff' })
}

function addRect(document: EditorDocument, id: string, x: number, y: number, width = 20, height = 10): void {
  document.rootLayerIds = [...document.rootLayerIds, id]
  document.layers[id] = {
    id, type: 'shape', shape: 'rectangle', name: id, parentId: null,
    visible: true, locked: false, opacity: 1, blendMode: 'normal',
    size: { width, height }, transform: { ...TRANSFORM, x, y },
    fill: { kind: 'solid', color: '#f00' },
  } as never
}

describe('align to reference layer', () => {
  beforeEach(() => {
    resetDesignActionsForTests()
    registerBuiltinDesignActions()
  })

  it('offers nothing without a reference', () => {
    const document = doc()
    addRect(document, 'a', 0, 0)
    addRect(document, 'b', 50, 0)
    const kinds = listCandidates({ document, selection: ['a', 'b'] }).map((c) => c.kind)
    expect(kinds).not.toContain('align-to-reference')
  })

  it('offers nothing when the reference is the only selection', () => {
    const document = doc()
    addRect(document, 'a', 0, 0)
    const kinds = listCandidates({ document, selection: ['a'], referenceLayerId: 'a' }).map((c) => c.kind)
    expect(kinds).not.toContain('align-to-reference')
  })

  it('ignores a reference that no longer exists', () => {
    const document = doc()
    addRect(document, 'a', 0, 0)
    addRect(document, 'b', 50, 0)
    const context = { document, selection: ['a', 'b'], referenceLayerId: 'gone' }
    expect(listCandidates(context).some((c) => c.kind === 'align-to-reference')).toBe(false)
  })

  it('aligns targets to the reference box and never moves the reference', () => {
    const document = doc()
    addRect(document, 'ref', 100, 100, 40, 20)
    addRect(document, 'a', 0, 0)
    addRect(document, 'b', 30, 200)
    const context = { document, selection: ['ref', 'a', 'b'], referenceLayerId: 'ref' }
    const patches = findCandidate(context, 'align-to-reference', '左对齐')?.expand(context) ?? []
    // a 与 b 都贴到 x=100；参考自身不在补丁里
    expect(patches).toEqual([
      { op: 'replace', path: ['layers', 'a', 'transform', 'x'], value: 100 },
      { op: 'replace', path: ['layers', 'b', 'transform', 'x'], value: 100 },
    ])
  })

  it('centres inside the reference box, not the canvas', () => {
    const document = doc()
    addRect(document, 'ref', 100, 0, 40, 10)
    addRect(document, 'a', 0, 50, 20, 10)
    const context = { document, selection: ['ref', 'a'], referenceLayerId: 'ref' }
    // 参考框 x=100..140 → 居中目标 = 100 + (40-20)/2 = 110
    expect(findCandidate(context, 'align-to-reference', '水平居中')?.expand(context)).toEqual([
      { op: 'replace', path: ['layers', 'a', 'transform', 'x'], value: 110 },
    ])
  })

  it('names the reference in the description', () => {
    const document = doc()
    addRect(document, 'ref', 0, 0)
    addRect(document, 'a', 50, 0)
    const context = { document, selection: ['ref', 'a'], referenceLayerId: 'ref' }
    expect(findCandidate(context, 'align-to-reference', '左对齐')?.description).toContain('ref')
  })
})
