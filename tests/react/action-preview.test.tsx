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
import { describePatches, resetDesignActionsForTests } from '../../src/core/actions/types.js'
import { resetBuiltinDesignActionFlagForTests } from '../../src/core/actions/builtin/index.js'

const TRANSFORM = {
  x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0,
  flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
}

function makeDocument(rects: Array<{ id: string; x: number; y: number }>): any {
  const layers: Record<string, any> = {}
  for (const rect of rects) {
    layers[rect.id] = {
      id: rect.id, type: 'shape', shape: 'rectangle', name: rect.id, parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'normal',
      size: { width: 20, height: 10 }, transform: { ...TRANSFORM, x: rect.x, y: rect.y },
      fill: { kind: 'solid', color: '#f00' },
    }
  }
  return { id: 'd', canvas: { width: 200, height: 200, background: '#fff' }, rootLayerIds: rects.map((r) => r.id), layers, assets: {} }
}

describe('describePatches', () => {
  it('renders a before → after line for a transform field', () => {
    const document = makeDocument([{ id: 'a', x: 30, y: 0 }])
    const lines = describePatches(
      [{ op: 'replace', path: ['layers', 'a', 'transform', 'x'], value: 0 }],
      document,
    )
    expect(lines).toEqual(['a · X 坐标：30 → 0'])
  })

  it('handles layer-level fields', () => {
    const document = makeDocument([{ id: 'a', x: 0, y: 0 }])
    document.layers.a.fontSize = 20
    const lines = describePatches([{ op: 'replace', path: ['layers', 'a', 'fontSize'], value: 25 }], document)
    expect(lines).toEqual(['a · 字号：20 → 25'])
  })
})

describe('action hover preview', () => {
  beforeEach(() => {
    resetDesignActionsForTests()
    resetBuiltinDesignActionFlagForTests()
    applyPatches.mockReset()
    mockSelection = ['a', 'b']
  })

  afterEach(() => cleanup())

  it('shows the change list on hover without touching the document', () => {
    mockDocument = makeDocument([{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 100, y: 0 }])
    const { container } = render(<ActionCandidates />)

    fireEvent.mouseEnter(container.querySelector('[data-canvasforge-action-candidate="align-to-canvas/左对齐"]') as Element)
    const preview = container.querySelector('[data-canvasforge-action-preview="align-to-canvas/左对齐"]')
    expect(preview).toBeTruthy()
    expect(preview?.textContent).toContain('b · X 坐标：100 → 0')

    // 预览不写文档、不进 History
    expect(applyPatches).not.toHaveBeenCalled()
  })

  it('clears the preview on mouse leave', () => {
    mockDocument = makeDocument([{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 100, y: 0 }])
    const { container } = render(<ActionCandidates />)
    const chip = container.querySelector('[data-canvasforge-action-candidate="align-to-canvas/左对齐"]') as Element
    fireEvent.mouseEnter(chip)
    expect(container.querySelector('[data-canvasforge-action-preview]')).toBeTruthy()
    fireEvent.mouseLeave(chip)
    expect(container.querySelector('[data-canvasforge-action-preview]')).toBeNull()
  })

  it('explains that a satisfied action would change nothing', () => {
    mockDocument = makeDocument([{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 0, y: 40 }])
    const { container } = render(<ActionCandidates />)
    fireEvent.mouseEnter(container.querySelector('[data-canvasforge-action-candidate="align-to-canvas/左对齐"]') as Element)
    const preview = container.querySelector('[data-canvasforge-action-preview]')
    expect(preview?.textContent).toContain('panel.canvasforge.builtin.properties.actions.noop')
  })

  it('shows the preview on keyboard focus too', () => {
    mockDocument = makeDocument([{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 100, y: 0 }])
    const { container } = render(<ActionCandidates />)
    fireEvent.focus(container.querySelector('[data-canvasforge-action-candidate="align-to-canvas/左对齐"]') as Element)
    expect(container.querySelector('[data-canvasforge-action-preview]')).toBeTruthy()
  })
})
