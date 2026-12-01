import { Component, type ReactNode } from 'react'

import type { EditorDiagnostic } from '../types.js'
import { useI18n } from '../../i18n/index.js'

interface PanelErrorBoundaryProps {
  panelId: string
  onDiagnostic?: (diagnostic: EditorDiagnostic) => void
  children: ReactNode
}

interface PanelErrorBoundaryState {
  hasError: boolean
}

export class PanelErrorBoundary extends Component<
  PanelErrorBoundaryProps,
  PanelErrorBoundaryState
> {
  state: PanelErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): PanelErrorBoundaryState {
    return { hasError: true }
  }

  componentDidCatch(error: unknown): void {
    this.props.onDiagnostic?.({
      category: 'panel',
      code: 'panel-render-failed',
      message: `Panel render failed: ${this.props.panelId}`,
      cause: error,
    })
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="canvasforge-panel-error" data-panel-error={this.props.panelId}>
          <PanelErrorLabel />
        </div>
      )
    }
    return this.props.children
  }
}

/** 错误边界是 class，无法直接用 hook；文案由这个函数组件承载。 */
function PanelErrorLabel(): ReactNode {
  const { t } = useI18n()
  return <>{t('editor.app.panelError')}</>
}
