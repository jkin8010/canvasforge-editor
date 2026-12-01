import { beforeEach, describe, expect, it } from 'vitest'

import { createEmptyDocument, type EditorDocument } from '../../../src/core/index.js'
import { findCandidate, listCandidates, resetDesignActionsForTests } from '../../../src/core/actions/types.js'
import { registerBuiltinDesignActions } from '../../../src/core/actions/builtin/index.js'
import { selectionBounds } from '../../../src/core/actions/builtin/align-to-canvas.js'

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

describe('align to selection bounds', () => {
  beforeEach(() => {
    resetDesignActionsForTests()
    registerBuiltinDesignActions()
  })

  it('needs at least two layers', () => {
    const single = doc()
    addRect(single, 'a', 10, 10)
    expect(listCandidates({ document: single, selection: ['a'] }).some((c) => c.kind === 'align-to-selection-bounds')).toBe(false)

    const pair = doc()
    addRect(pair, 'a', 10, 10)
    addRect(pair, 'b', 80, 10)
    expect(listCandidates({ document: pair, selection: ['a', 'b'] }).some((c) => c.kind === 'align-to-selection-bounds')).toBe(true)
  })

  it('computes the union bounds of the selection', () => {
    const document = doc()
    addRect(document, 'a', 10, 20, 20, 10)
    addRect(document, 'b', 80, 50, 40, 30)
    expect(selectionBounds([document.layers.a!, document.layers.b!])).toEqual({ x: 10, y: 20, width: 110, height: 60 })
  })

  it('aligns both layers to the union left edge', () => {
    const document = doc()
    addRect(document, 'a', 10, 20)
    addRect(document, 'b', 80, 50)
    const context = { document, selection: ['a', 'b'] }
    // 包围盒左边界 10；a 已在 10 不动，b 从 80 移到 10
    expect(findCandidate(context, 'align-to-selection-bounds', '左对齐')?.expand(context)).toEqual([
      { op: 'replace', path: ['layers', 'b', 'transform', 'x'], value: 10 },
    ])
  })

  it('centres within the union bounds, not the canvas', () => {
    const document = doc()
    addRect(document, 'a', 10, 0, 20, 10)
    addRect(document, 'b', 110, 0, 20, 10)
    const context = { document, selection: ['a', 'b'] }
    // 包围盒 x=10..130（宽 120），居中目标 = 10 + (120-20)/2 = 60
    const patches = findCandidate(context, 'align-to-selection-bounds', '水平居中')?.expand(context) ?? []
    expect(patches).toEqual([
      { op: 'replace', path: ['layers', 'a', 'transform', 'x'], value: 60 },
      { op: 'replace', path: ['layers', 'b', 'transform', 'x'], value: 60 },
    ])
  })

  it('describes the reference so the two align families are distinguishable', () => {
    const document = doc()
    addRect(document, 'a', 10, 0)
    addRect(document, 'b', 50, 0)
    const context = { document, selection: ['a', 'b'] }
    const canvasCandidate = findCandidate(context, 'align-to-canvas', '左对齐')
    const boundsCandidate = findCandidate(context, 'align-to-selection-bounds', '左对齐')
    expect(canvasCandidate?.description).toContain('画布')
    expect(boundsCandidate?.description).toContain('包围盒')
  })

  it('emits nothing when already aligned to the union edge', () => {
    const document = doc()
    addRect(document, 'a', 10, 0)
    addRect(document, 'b', 10, 40)
    const context = { document, selection: ['a', 'b'] }
    expect(findCandidate(context, 'align-to-selection-bounds', '左对齐')?.expand(context)).toEqual([])
  })
})
