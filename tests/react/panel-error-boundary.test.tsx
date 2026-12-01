// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'

import { PanelErrorBoundary } from '../../src/react/workspace/panel-error-boundary.js'
import { withI18n } from '../helpers/render-with-i18n.js'

function GoodPanel(): React.ReactNode {
  return <div data-testid="good-panel">Good</div>
}

function BadPanel(): React.ReactNode {
  throw new Error('panel crashed')
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('PanelErrorBoundary', () => {
  it('renders children when no error occurs', () => {
    render(withI18n(
      <PanelErrorBoundary panelId="good">
        <GoodPanel />
      </PanelErrorBoundary>,
    ))
    expect(screen.getByTestId('good-panel')).toBeDefined()
  })

  it('shows error state and reports diagnostic when panel throws', () => {
    const onDiagnostic = vi.fn()
    render(withI18n(
      <PanelErrorBoundary panelId="crasher" onDiagnostic={onDiagnostic}>
        <BadPanel />
      </PanelErrorBoundary>,
    ))
    expect(screen.getByText('Panel error')).toBeDefined()
    expect(onDiagnostic).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'panel',
        code: 'panel-render-failed',
        message: 'Panel render failed: crasher',
      }),
    )
  })

  it('includes the panel id in the error element', () => {
    render(withI18n(
      <PanelErrorBoundary panelId="specific-id">
        <BadPanel />
      </PanelErrorBoundary>,
    ))
    expect(document.querySelector('[data-panel-error="specific-id"]')).not.toBeNull()
  })
})
