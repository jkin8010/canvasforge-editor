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

describe('set-spacing action', () => {
  beforeEach(() => {
    resetDesignActionsForTests()
    registerBuiltinDesignActions()
  })

  it('requires at least two layers', () => {
    const single = doc()
    addRect(single, 'a', 0, 0)
    expect(listCandidates({ document: single, selection: ['a'] }).some((c) => c.kind === 'set-spacing')).toBe(false)

    const pair = doc()
    addRect(pair, 'a', 0, 0)
    addRect(pair, 'b', 100, 0)
    expect(listCandidates({ document: pair, selection: ['a', 'b'] }).some((c) => c.kind === 'set-spacing')).toBe(true)
  })

  it('offers three fixed gaps', () => {
    const document = doc()
    addRect(document, 'a', 0, 0)
    addRect(document, 'b', 100, 0)
    const labels = listCandidates({ document, selection: ['a', 'b'] })
      .filter((c) => c.kind === 'set-spacing')
      .map((c) => c.label)
    expect(labels).toEqual(['紧凑 8px', '标准 16px', '宽松 32px'])
  })

  it('packs a horizontal row to the chosen gap', () => {
    const document = doc()
    addRect(document, 'a', 0, 0, 20, 10)
    addRect(document, 'b', 100, 0, 20, 10)
    const context = { document, selection: ['a', 'b'] }
    // 包围盒 120x10 → 主轴水平；首个不动，第二个贴到 0+20+8
    expect(findCandidate(context, 'set-spacing', '紧凑 8px')?.expand(context)).toEqual([
      { op: 'replace', path: ['layers', 'b', 'transform', 'x'], value: 28 },
    ])
  })

  it('packs a vertical column when the bounding box is taller', () => {
    const document = doc()
    addRect(document, 'a', 0, 0, 10, 20)
    addRect(document, 'b', 0, 90, 10, 20)
    const context = { document, selection: ['a', 'b'] }
    expect(findCandidate(context, 'set-spacing', '标准 16px')?.expand(context)).toEqual([
      { op: 'replace', path: ['layers', 'b', 'transform', 'y'], value: 36 },
    ])
  })

  it('keeps the first layer in place and orders by current position', () => {
    const document = doc()
    // 故意把选择顺序倒过来，验证按位置排序而不是按 selection 顺序
    addRect(document, 'far', 100, 0, 20, 10)
    addRect(document, 'near', 0, 0, 20, 10)
    const context = { document, selection: ['far', 'near'] }
    const patches = findCandidate(context, 'set-spacing', '紧凑 8px')?.expand(context) ?? []
    expect(patches).toEqual([{ op: 'replace', path: ['layers', 'far', 'transform', 'x'], value: 28 }])
  })

  it('emits nothing when the gap is already correct', () => {
    const document = doc()
    addRect(document, 'a', 0, 0, 20, 10)
    addRect(document, 'b', 28, 0, 20, 10)
    const context = { document, selection: ['a', 'b'] }
    expect(findCandidate(context, 'set-spacing', '紧凑 8px')?.expand(context)).toEqual([])
  })

  it('accounts for transform scale when measuring the footprint', () => {
    const document = doc()
    addRect(document, 'a', 0, 0, 20, 10)
    document.layers.a = { ...document.layers.a, transform: { ...document.layers.a!.transform, scaleX: 2 } } as never
    addRect(document, 'b', 200, 0, 20, 10)
    const context = { document, selection: ['a', 'b'] }
    // a 实际宽 40 → b 贴到 0+40+8
    expect(findCandidate(context, 'set-spacing', '紧凑 8px')?.expand(context)).toEqual([
      { op: 'replace', path: ['layers', 'b', 'transform', 'x'], value: 48 },
    ])
  })
})
