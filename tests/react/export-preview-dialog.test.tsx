// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ExportPreviewDialog } from '../../src/react/workspace/export-preview-dialog.js'

vi.mock('../../src/i18n/index.js', () => ({
  useI18n: () => ({ t: (key: string) => key, language: 'zh-CN', setLanguage: () => undefined }),
}))

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

describe('ExportPreviewDialog', () => {
  beforeEach(() => {
    // jsdom 不实现 createObjectURL / revokeObjectURL
    URL.createObjectURL = vi.fn(() => 'blob:preview')
    URL.revokeObjectURL = vi.fn()
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  function renderDialog(overrides: Partial<Parameters<typeof ExportPreviewDialog>[0]> = {}) {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    const view = render(
      <ExportPreviewDialog
        bytes={PNG}
        mimeType="image/png"
        width={64}
        height={48}
        busy={false}
        onConfirm={onConfirm}
        onCancel={onCancel}
        {...overrides}
      />,
    )
    return { view, onConfirm, onCancel }
  }

  it('creates the object url with the given mime type', () => {
    renderDialog({ mimeType: 'image/gif' })
    const call = (URL.createObjectURL as unknown as { mock: { calls: Array<[Blob]> } }).mock.calls[0]
    expect(call?.[0]).toBeInstanceOf(Blob)
    expect(call?.[0].type).toBe('image/gif')
  })

  it('shows the rendered image and its size', () => {
    const { view } = renderDialog()
    const image = view.container.querySelector('[data-canvasforge-export-preview-image]') as HTMLImageElement
    expect(image).toBeTruthy()
    expect(image.getAttribute('src')).toBe('blob:preview')
    expect(view.container.querySelector('[data-canvasforge-export-preview-meta]')?.textContent).toContain('64 × 48')
  })

  it('reports the font actually used when provided', () => {
    const { view } = renderDialog({ fontNote: 'Font: Noto Sans SC (noto-sans-sc-400.ttf)' })
    expect(view.container.querySelector('[data-canvasforge-export-preview-font]')?.textContent).toContain('noto-sans-sc-400.ttf')
  })

  it('does not show a font note when no text layer exists', () => {
    const { view } = renderDialog()
    expect(view.container.querySelector('[data-canvasforge-export-preview-font]')).toBeNull()
  })

  it('fires onConfirm from the primary button', () => {
    const { view, onConfirm } = renderDialog()
    const button = view.container.querySelector('[data-canvasforge-export-preview-action="confirm"]') as HTMLButtonElement
    fireEvent.click(button)
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('fires onCancel from both the close icon and the cancel button', () => {
    const { view, onCancel } = renderDialog()
    const buttons = view.container.querySelectorAll('[data-canvasforge-export-preview-action="cancel"]')
    expect(buttons.length).toBe(2)
    buttons.forEach((button) => fireEvent.click(button))
    expect(onCancel).toHaveBeenCalledTimes(2)
  })

  it('disables the confirm button while busy', () => {
    const { view } = renderDialog({ busy: true })
    const button = view.container.querySelector('[data-canvasforge-export-preview-action="confirm"]') as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it('revokes the object url on unmount', () => {
    const { view } = renderDialog()
    view.unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview')
  })
})
