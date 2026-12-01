// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const applyPatches = vi.fn()
let mockDocument: any
let mockSelection: string[]

vi.mock('../../src/react/editor/editor-context.js', () => ({
  useEditor: () => ({ document: mockDocument, selection: mockSelection, applyPatches }),
}))
vi.mock('../../src/i18n/index.js', () => ({
  useI18n: () => ({ t: (key: string) => key, language: 'zh-CN', setLanguage: () => undefined }),
}))

import { ActionCandidates } from '../../src/react/plugins/builtin/action-candidates.js'
import { resetDesignActionsForTests } from '../../src/core/actions/types.js'
import { resetBuiltinDesignActionFlagForTests } from '../../src/core/actions/builtin/index.js'

const TRANSFORM = {
  x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0,
  flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
}

function makeDocument(layer: 'rect' | 'text'): any {
  return {
    id: 'd', canvas: { width: 100, height: 100, background: '#fff' }, rootLayerIds: ['l1'],
    layers: {
      l1: layer === 'rect'
        ? { id: 'l1', type: 'shape', shape: 'rectangle', name: 'r', parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'normal', size: { width: 20, height: 10 }, transform: { ...TRANSFORM, x: 30 }, fill: { kind: 'solid', color: '#f00' } }
        : { id: 'l1', type: 'text', text: 'Hi', fontFamily: 'sans-serif', fontSize: 20, align: 'left', fill: { kind: 'solid', color: '#000' }, name: 't', parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'normal', size: { width: 40, height: 20 }, transform: { ...TRANSFORM } },
    },
    assets: {},
  }
}

describe('ActionCandidates', () => {
  beforeEach(() => {
    resetDesignActionsForTests()
    resetBuiltinDesignActionFlagForTests()
    applyPatches.mockReset()
    mockSelection = ['l1']
  })

  afterEach(() => {
    cleanup()
  })

  it('renders nothing when there is no selection', () => {
    mockDocument = makeDocument('rect')
    mockSelection = []
    const { container } = render(<ActionCandidates />)
    expect(container.querySelector('[data-canvasforge-region="action-candidates"]')).toBeNull()
  })

  it('renders align candidates for a shape', () => {
    mockDocument = makeDocument('rect')
    const { container } = render(<ActionCandidates />)
    const buttons = Array.from(container.querySelectorAll('[data-canvasforge-action-candidate]')).map((node) =>
      node.getAttribute('data-canvasforge-action-candidate'),
    )
    expect(buttons).toContain('align-to-canvas/左对齐')
    expect(buttons.some((id) => id?.startsWith('scale-type/'))).toBe(false)
  })

  it('applies the expanded patches and labels the history entry', () => {
    mockDocument = makeDocument('rect')
    const { container } = render(<ActionCandidates />)
    fireEvent.click(container.querySelector('[data-canvasforge-action-candidate="align-to-canvas/左对齐"]') as Element)

    expect(applyPatches).toHaveBeenCalledTimes(1)
    const [patches, label] = applyPatches.mock.calls[0] as [any[], string]
    expect(patches).toEqual([{ op: 'replace', path: ['layers', 'l1', 'transform', 'x'], value: 0 }])
    expect(label).toBe('左对齐')
  })

  it('does not call applyPatches when the action is already satisfied', () => {
    mockDocument = makeDocument('rect')
    mockDocument.layers.l1.transform.x = 0
    const { container } = render(<ActionCandidates />)
    fireEvent.click(container.querySelector('[data-canvasforge-action-candidate="align-to-canvas/左对齐"]') as Element)
    expect(applyPatches).not.toHaveBeenCalled()
  })

  it('shows scale-type candidates for text layers', () => {
    mockDocument = makeDocument('text')
    const { container } = render(<ActionCandidates />)
    const buttons = Array.from(container.querySelectorAll('[data-canvasforge-action-candidate]')).map((node) =>
      node.getAttribute('data-canvasforge-action-candidate'),
    )
    expect(buttons).toContain('scale-type/放大 25%')
  })
})
