// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'

import type { TextureDraftDefinition } from '../../src/core/index.js'
import { TextureOptionsBar } from '../../src/react/texture/texture-options-bar.js'
import {
  initialTextureSessionState,
  textureSessionReducer,
  type TextureSessionIdentity,
  type TextureSessionState,
} from '../../src/react/texture/texture-session.js'
import { withI18n } from '../helpers/render-with-i18n.js'

const IDENTITY: TextureSessionIdentity = {
  documentId: 'doc-1',
  layerId: 'layer-1',
  sourceAssetId: 'subject',
  sourceRevision: 'subject-rev',
  textureAssetId: 'texture',
  textureRevision: 'texture-rev',
  baseRevision: '0',
}

function draft(overrides: Partial<TextureDraftDefinition> = {}): TextureDraftDefinition {
  return {
    layerId: 'layer-1',
    sourceAssetId: 'subject',
    sourceRevision: 'subject-rev',
    textureAssetId: 'texture',
    textureRevision: 'texture-rev',
    textureSize: { width: 100, height: 100 },
    bounds: { x: 0, y: 0, width: 200, height: 200 },
    projection: 'plane',
    plane: { offset: { x: 0, y: 0 }, scale: { x: 2, y: 2 }, rotation: 0 },
    opacity: 1,
    blendMode: 'normal',
    baseRevision: '0',
    textureRevisionNumber: 0,
    algorithmVersion: 1,
    ...overrides,
  }
}

function editing(definition = draft()): TextureSessionState {
  return textureSessionReducer(initialTextureSessionState, { type: 'begin', identity: IDENTITY, draft: definition })
}

function renderBar(state: TextureSessionState, handlers: Record<string, unknown> = {}) {
  const props = {
    state,
    onChangeProjection: vi.fn(),
    onChangePlane: vi.fn(),
    onChangeOpacity: vi.fn(),
    onChangeBlendMode: vi.fn(),
    onReset: vi.fn(),
    onApply: vi.fn(),
    onCancel: vi.fn(),
    ...handlers,
  }
  const { container } = render(withI18n(React.createElement(TextureOptionsBar, props)))
  return { container, props }
}

afterEach(() => cleanup())

describe('TextureOptionsBar', () => {
  it('exposes session state through data attributes', () => {
    const { container } = renderBar(editing())
    const root = container.querySelector('[data-canvasforge-region="texture-options"]')!
    expect(root.getAttribute('data-canvasforge-texture-status')).toBe('editing')
    expect(root.getAttribute('data-canvasforge-texture-projection')).toBe('plane')
  })

  it('disables Apply until the draft actually changes', () => {
    const untouched = renderBar(editing())
    const apply = untouched.container.querySelector('[data-canvasforge-texture-apply]') as HTMLButtonElement
    expect(apply.disabled).toBe(true)

    cleanup()
    const moved = renderBar(textureSessionReducer(editing(), { type: 'setOpacity', opacity: 0.4 }))
    const applyAfter = moved.container.querySelector('[data-canvasforge-texture-apply]') as HTMLButtonElement
    expect(applyAfter.disabled).toBe(false)
  })

  it('switches projection mode', () => {
    const { container, props } = renderBar(editing())
    fireEvent.click(container.querySelector('[data-canvasforge-texture-projection-option="quad"]')!)
    expect(props.onChangeProjection).toHaveBeenCalledWith('quad')
  })

  it('emits only a valid offset when the input is not a number', () => {
    const { container, props } = renderBar(editing())
    const input = container.querySelector('[data-canvasforge-texture-offset-x]') as HTMLInputElement
    // 清空输入框不能被当成 0 上抛（Number('') === 0 是经典陷阱）。
    fireEvent.change(input, { target: { value: '' } })
    expect(props.onChangePlane).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: '25' } })
    expect(props.onChangePlane).toHaveBeenCalledWith({ offset: { x: 25, y: 0 } })
  })

  it('passes rotation through in degrees', () => {
    // `plane.rotation` 的单位就是**度**；早先这里做了度→弧度换算，
    // 与草稿/几何层的单位不一致，导致输入 90 显示成 5157。
    const { container, props } = renderBar(editing())
    fireEvent.change(container.querySelector('[data-canvasforge-texture-rotation]')!, { target: { value: '90' } })
    expect(props.onChangePlane).toHaveBeenCalledWith({ rotation: 90 })
  })

  it('shows the stored rotation in degrees', () => {
    const { container } = renderBar(editing(draft({
      plane: { offset: { x: 0, y: 0 }, scale: { x: 2, y: 2 }, rotation: 45 },
    })))
    const input = container.querySelector('[data-canvasforge-texture-rotation]') as HTMLInputElement
    expect(input.value).toBe('45')
  })

  it('maps the opacity slider to a 0..1 value', () => {
    const { container, props } = renderBar(editing())
    fireEvent.change(container.querySelector('[data-canvasforge-texture-opacity]')!, { target: { value: '35' } })
    expect(props.onChangeOpacity).toHaveBeenCalledWith(0.35)
  })

  it('changes blend mode and fires reset/cancel', () => {
    const { container, props } = renderBar(editing())
    fireEvent.change(container.querySelector('[data-canvasforge-texture-blend]')!, { target: { value: 'multiply' } })
    expect(props.onChangeBlendMode).toHaveBeenCalledWith('multiply')

    fireEvent.click(container.querySelector('[data-canvasforge-texture-reset]')!)
    expect(props.onReset).toHaveBeenCalledTimes(1)
    fireEvent.click(container.querySelector('[data-canvasforge-texture-cancel]')!)
    expect(props.onCancel).toHaveBeenCalledTimes(1)
  })

  it('disables every control outside the editing state', () => {
    const { container } = renderBar(initialTextureSessionState)
    const root = container.querySelector('[data-canvasforge-region="texture-options"]')!
    expect(root.getAttribute('data-canvasforge-texture-editable')).toBe('false')
    const buttons = [...container.querySelectorAll('button')] as HTMLButtonElement[]
    expect(buttons.length).toBeGreaterThan(0)
    for (const button of buttons) expect(button.disabled).toBe(true)
  })

  it('hides plane-only fields in quad mode', () => {
    const quadState = textureSessionReducer(editing(), { type: 'setProjection', projection: 'quad' })
    const { container } = renderBar(quadState)
    expect(container.querySelector('[data-canvasforge-texture-offset-x]')).toBeNull()
    expect(container.querySelector('[data-canvasforge-texture-opacity]')).not.toBeNull()
  })
})
