import { beforeEach, describe, expect, it } from 'vitest'

import { createEmptyDocument, type EditorDocument } from '../../../src/core/index.js'
import {
  findCandidate,
  listCandidates,
  registerDesignAction,
  resetDesignActionsForTests,
} from '../../../src/core/actions/types.js'
import { registerBuiltinDesignActions } from '../../../src/core/actions/builtin/index.js'

function docWith(size: { width: number; height: number }): EditorDocument {
  return createEmptyDocument({ id: 'd', name: 'd', width: size.width, height: size.height, background: '#ffffff' })
}

const TRANSFORM = {
  x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0,
  flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
}

function addRect(document: EditorDocument, id: string, width: number, height: number, x = 0, y = 0): void {
  document.rootLayerIds = [...document.rootLayerIds, id]
  document.layers[id] = {
    id, type: 'shape', shape: 'rectangle', name: id, parentId: null,
    visible: true, locked: false, opacity: 1, blendMode: 'normal',
    size: { width, height }, transform: { ...TRANSFORM, x, y },
    fill: { kind: 'solid', color: '#ff0000' },
  } as never
}

function addText(document: EditorDocument, id: string, fontSize: number): void {
  document.rootLayerIds = [...document.rootLayerIds, id]
  document.layers[id] = {
    id, type: 'text', text: 'Hi', fontFamily: 'sans-serif', fontSize,
    align: 'left', fill: { kind: 'solid', color: '#000000' }, name: id, parentId: null,
    visible: true, locked: false, opacity: 1, blendMode: 'normal',
    size: { width: 40, height: 20 }, transform: { ...TRANSFORM },
  } as never
}

describe('design action registry', () => {
  beforeEach(() => {
    resetDesignActionsForTests()
    registerBuiltinDesignActions()
  })

  it('rejects duplicate registrations', () => {
    expect(() =>
      registerDesignAction({ kind: 'align-to-canvas', label: 'dup', matches: () => false, candidates: () => [] }),
    ).toThrow(/DESIGN_ACTION_DUPLICATE/)
  })

  it('hides actions when nothing is selected', () => {
    const document = docWith({ width: 100, height: 100 })
    expect(listCandidates({ document, selection: [] })).toEqual([])
  })

  it('offers six align modes for a shape selection', () => {
    const document = docWith({ width: 100, height: 100 })
    addRect(document, 'r1', 20, 10)
    const candidates = listCandidates({ document, selection: ['r1'] }).filter((c) => c.kind === 'align-to-canvas')
    expect(candidates.map((c) => c.label)).toEqual(['左对齐', '水平居中', '右对齐', '顶对齐', '垂直居中', '底对齐'])
  })

  it('expands left align to x = 0', () => {
    const document = docWith({ width: 100, height: 100 })
    addRect(document, 'r1', 20, 10, 37, 42)
    const candidate = findCandidate({ document, selection: ['r1'] }, 'align-to-canvas', '左对齐')
    expect(candidate?.expand({ document, selection: ['r1'] })).toEqual([
      { op: 'replace', path: ['layers', 'r1', 'transform', 'x'], value: 0 },
    ])
  })

  it('centres using the scaled footprint', () => {
    const document = docWith({ width: 100, height: 100 })
    addRect(document, 'r1', 20, 10)
    document.layers.r1 = { ...document.layers.r1, transform: { ...document.layers.r1!.transform, scaleX: 2 } } as never
    const candidate = findCandidate({ document, selection: ['r1'] }, 'align-to-canvas', '水平居中')
    // 实际宽 40 → (100 - 40) / 2 = 30
    expect(candidate?.expand({ document, selection: ['r1'] })).toEqual([
      { op: 'replace', path: ['layers', 'r1', 'transform', 'x'], value: 30 },
    ])
  })

  it('is a pure function of the context', () => {
    const document = docWith({ width: 100, height: 100 })
    addRect(document, 'r1', 20, 10, 5, 5)
    addRect(document, 'r2', 30, 10, 5, 5)
    const context = { document, selection: ['r1', 'r2'] }
    const candidate = findCandidate(context, 'align-to-canvas', '右对齐')!
    expect(candidate.expand(context)).toEqual(candidate.expand(context))
    // 两个图层都要被对齐
    expect(candidate.expand(context)).toHaveLength(2)
  })
})

describe('scale-type action', () => {
  beforeEach(() => {
    resetDesignActionsForTests()
    registerBuiltinDesignActions()
  })

  it('only shows up for text layers', () => {
    const shapeDoc = docWith({ width: 50, height: 50 })
    addRect(shapeDoc, 'r1', 10, 10)
    expect(listCandidates({ document: shapeDoc, selection: ['r1'] }).some((c) => c.kind === 'scale-type')).toBe(false)

    const textDoc = docWith({ width: 50, height: 50 })
    addText(textDoc, 't1', 20)
    expect(listCandidates({ document: textDoc, selection: ['t1'] }).some((c) => c.kind === 'scale-type')).toBe(true)
  })

  it('scales the font size by the chosen ratio', () => {
    const document = docWith({ width: 50, height: 50 })
    addText(document, 't1', 20)
    const context = { document, selection: ['t1'] }
    expect(findCandidate(context, 'scale-type', '放大 25%')?.expand(context)).toEqual([
      { op: 'replace', path: ['layers', 't1', 'fontSize'], value: 25 },
    ])
  })

  it('clamps to the allowed range and skips no-op changes', () => {
    const document = docWith({ width: 50, height: 50 })
    addText(document, 'big', 1000)
    const context = { document, selection: ['big'] }
    // 1000 * 1.5 = 1500 → 截到 1024
    expect(findCandidate(context, 'scale-type', '放大 50%')?.expand(context)).toEqual([
      { op: 'replace', path: ['layers', 'big', 'fontSize'], value: 1024 },
    ])

    const tiny = docWith({ width: 50, height: 50 })
    addText(tiny, 'tiny', 1)
    const tinyContext = { document: tiny, selection: ['tiny'] }
    // 1 * 0.8 = 0.8 → 截到 1 → 与现值相同 → 不产生补丁
    expect(findCandidate(tinyContext, 'scale-type', '缩小 20%')?.expand(tinyContext)).toEqual([])
  })
})

describe('equivalence with manual edits', () => {
  beforeEach(() => {
    resetDesignActionsForTests()
    registerBuiltinDesignActions()
  })

  it('align left produces exactly the patch a human would apply', () => {
    const document = docWith({ width: 200, height: 120 })
    addRect(document, 'r1', 40, 20, 77, 33)
    const candidate = findCandidate({ document, selection: ['r1'] }, 'align-to-canvas', '左对齐')!
    const manualPatch = { op: 'replace', path: ['layers', 'r1', 'transform', 'x'], value: 0 }
    expect(candidate.expand({ document, selection: ['r1'] })).toEqual([manualPatch])
  })

  it('centre vertical matches the arithmetic a human would do', () => {
    const document = docWith({ width: 200, height: 120 })
    addRect(document, 'r1', 40, 20, 0, 0)
    const candidate = findCandidate({ document, selection: ['r1'] }, 'align-to-canvas', '垂直居中')!
    expect(candidate.expand({ document, selection: ['r1'] })).toEqual([
      { op: 'replace', path: ['layers', 'r1', 'transform', 'y'], value: 50 },
    ])
  })
})
