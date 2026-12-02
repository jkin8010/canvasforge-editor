import { useCallback, useMemo, useState } from 'react'

import type { PanelDefinition, ToolPresentationDefinition } from '../plugins/types.js'
import type { WorkspaceLayoutController } from '../layout/use-workspace-layout.js'
import type { EditorSessionValue } from '../session/types.js'
import type { ViewportState } from '../../engine/types.js'
import type { EditorDiagnostic } from '../types.js'
import { useEditor } from '../editor/editor-context.js'
import { CanvasViewport } from './canvas-viewport.js'
import { ContextOptionsBar } from './context-options-bar.js'
import { MenuBar } from './menu-bar.js'
import type { ActionRegistry } from '../actions/index.js'
import { DockArea } from './dock-area.js'
import { DocumentTabs } from './document-tabs.js'
import { StatusBar } from './status-bar.js'
import { ToolRail } from './tool-rail.js'

interface WorkspaceShellProps {
  tools: readonly ToolPresentationDefinition[]
  panels: readonly PanelDefinition[]
  layout: WorkspaceLayoutController
  session: EditorSessionValue
  onDiagnostic?: (diagnostic: EditorDiagnostic) => void
  documents: readonly import('../../core/index.js').EditorDocument[]
  onSelectDocument(documentId: string): void
  /** 关闭某个文档页签；缺省时不显示关闭键。 */
  onCloseDocument?(documentId: string): void
  initialViewport?: ViewportState
  onViewportChange(viewport: ViewportState): void
  /** 传 `false` 时隐藏参数栏里的内置导出控件（Host 自建导出面板）。 */
  showExportControls?: boolean
  /** 传 `false` 时隐藏顶部 Application Menu（Host 自建全局菜单）。 */
  showMenuBar?: boolean
  /** 菜单读取的动作注册表；缺省是内置注册表。 */
  actionRegistry?: ActionRegistry
  /** 菜单动作失败的上报出口（Host 接自己的日志/提示；缺省写 console.error）。 */
  onActionError?(error: unknown, actionId: string): void
  /** 画布右键菜单裁剪配置，与图层面板共用同一份白名单。 */
  layerMenu?: import('../plugins/builtin/layer-actions-menu.js').LayerActionsMenuConfig
}

export function WorkspaceShell({
  tools,
  panels,
  layout,
  session,
  onDiagnostic,
  documents,
  onSelectDocument,
  onCloseDocument,
  initialViewport,
  onViewportChange,
  showExportControls,
  showMenuBar,
  actionRegistry,
  onActionError,
  layerMenu,
}: WorkspaceShellProps): React.ReactNode {
  // 跟踪当前画布缩放，供状态栏显示。`CanvasViewport` 是唯一事实源，
  // 这里只是把它的变化同步给状态栏，不参与视图计算。
  const [statusViewport, setStatusViewport] = useState<ViewportState | undefined>(initialViewport)
  /** 把 viewport 变化同时同步给状态栏与外部回调。 */
  const handleViewportChange = useCallback((next: ViewportState) => {
    setStatusViewport(next)
    onViewportChange(next)
  }, [onViewportChange])
  const editor = useEditor()

  const activeTool = useMemo(
    () => tools.find((t) => t.toolId === editor.activeToolId) ?? null,
    [tools, editor.activeToolId],
  )

  return (
    <div className="canvasforge-workspace-shell">
      {showMenuBar === false ? null : (
        <MenuBar
          {...(actionRegistry === undefined ? {} : { registry: actionRegistry })}
          {...(onActionError === undefined ? {} : { onActionError })}
        />
      )}
      <ContextOptionsBar
        activeTool={activeTool}
        {...(showExportControls === undefined ? {} : { showExportControls })}
      />
      <div className="canvasforge-workspace-body">
        <ToolRail
          tools={tools}
          activeToolId={editor.activeToolId}
          onSelectTool={editor.setActiveTool}
        />
        <div className="canvasforge-canvas-column">
          <DocumentTabs
            documents={documents}
            activeDocumentId={editor.document.id}
            onSelect={onSelectDocument}
            {...(onCloseDocument ? { onClose: onCloseDocument } : {})}
          />
          <CanvasViewport
            session={session}
            document={editor.document}
            initialViewport={initialViewport}
            onViewportChange={handleViewportChange}
            {...(layerMenu === undefined ? {} : { layerMenu })}
          />
        </div>
        <DockArea panels={panels} layout={layout} onDiagnostic={onDiagnostic} />
      </div>
      <StatusBar
        documentName={editor.document.metadata.name}
        status={session.status.state}
        resizeMode={editor.resizeMode}
        {...(statusViewport ? { zoom: statusViewport.zoom } : {})}
        canvasSize={editor.document.canvas}
      />
    </div>
  )
}
