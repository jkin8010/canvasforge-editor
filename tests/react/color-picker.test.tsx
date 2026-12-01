// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import React from 'react'

vi.mock('@uiw/react-color-chrome', () => ({
  ChromeInputType: { HEXA: 'hexa' },
  default: ({ onChange }: { onChange(color: { hex: string; hexa: string }): void }) => (
    <button type="button" aria-label="Emit picker alpha sample" onClick={() => onChange({ hex: '#ff0000', hexa: '#ff000080' })} />
  ),
}))

import { ColorPickerWithAlpha } from '../../src/react/components/color-picker.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('ColorPickerWithAlpha', () => {
  it('emits popup alpha samples immediately while the pointer gesture is active', () => {
    const onChange = vi.fn()
    const { container } = render(
      <ColorPickerWithAlpha
        id="popup-fill"
        label="Fill"
        value="#ff0000"
        alpha={100}
        onChange={onChange}
        onAlphaChange={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Fill' }))
    const popup = container.ownerDocument.querySelector('[role="dialog"]')!
    fireEvent.pointerDown(popup)
    fireEvent.click(screen.getByRole('button', { name: 'Emit picker alpha sample' }))

    expect(onChange).toHaveBeenCalledWith('#ff000080')
  })

  it('emits every alpha drag value and commits when the gesture ends', () => {
    const onAlphaChange = vi.fn()
    const onCommit = vi.fn()
    const { container } = render(
      <ColorPickerWithAlpha
        id="fill"
        label="Fill"
        value="#ff0000"
        alpha={50}
        onChange={vi.fn()}
        onAlphaChange={onAlphaChange}
        onCommit={onCommit}
      />,
    )
    const handle = container.querySelector('.canvasforge-number-input-drag-handle')!
    fireEvent.mouseDown(handle, { clientY: 100 })

    fireEvent.mouseMove(document, { clientY: 90 })
    fireEvent.mouseMove(document, { clientY: 80 })
    fireEvent.mouseMove(document, { clientY: 70 })

    expect(onAlphaChange.mock.calls.map(([value]) => value)).toEqual([60, 70, 80])
    fireEvent.mouseUp(document)

    expect(onAlphaChange.mock.calls.map(([value]) => value)).toEqual([60, 70, 80])
    expect(onCommit).toHaveBeenCalledOnce()
  })
})
