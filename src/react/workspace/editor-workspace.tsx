import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import type { EditorDocument } from '../../core/index.js'
import type { EngineFactory } from '../../engine/index.js'
import type { EditorEngine } from '../../engine/index.js'
import type { ViewportState } from '../../engine/types.js'
import type { EditorDiagnostic } from '../types.js'
import type { LayoutStorage } from '../layout/types.js'
import { useWorkspaceLayout } from '../layout/use-workspace-layout.js'
import { MemoryLayoutStorage } from '../layout/memory-layout-storage.js'
import { LocalStorageLayoutStorage, resolveLocalStorage } from '../layout/local-storage-layout-storage.js'
import type { LayerActionsMenuConfig } from '../plugins/builtin/layer-actions-menu.js'
import type { ActionRegistry } from '../actions/index.js'
import { ReactPluginHost } from '../plugins/react-plugin-host.js'
import type { PanelDefinition, ReactEditorPlugin, ToolPresentationDefinition } from '../plugins/types.js'
import { createMoveToolPlugin } from '../plugins/builtin/move-tool.js'
import { createFillToolPlugin } from '../plugins/builtin/fill-tool.js'
import { createPenToolPlugin } from '../plugins/builtin/pen-tool.js'
import { createPointerToolPlugin } from '../plugins/builtin/pointer-tool.js'
import { createSamObjectSelectionPlugin } from '../selection/sam/index.js'
import { createLayersPanelPlugin } from '../plugins/builtin/layers-panel.js'
import { createShapeToolsPlugin } from '../plugins/builtin/shape-tools.js'
import { createImageToolPlugin } from '../plugins/builtin/image-tool.js'
import { createEyedropperToolPlugin } from '../plugins/builtin/eyedropper-tool.js'
import { createMaskBrushToolPlugin } from '../plugins/builtin/mask-brush-tool.js'
import { createSelectionToolPlugin } from '../plugins/builtin/selection-tool.js'
import { createCropToolPlugin } from '../plugins/builtin/crop-tool.js'
import { createPropertiesPanelPlugin } from '../plugins/builtin/properties-panel.js'
import { createImageMetadataPanelPlugin } from '../plugins/builtin/image-metadata-panel.js'
import { createApngPanelPlugin } from '../plugins/builtin/apng-panel.js'
import { createAdjustmentsPanelPlugin } from '../plugins/builtin/adjustments-panel.js'
import { createMasksPanelPlugin } from '../plugins/builtin/masks-panel.js'
import { createChannelsPanelPlugin } from '../plugins/builtin/channels-panel.js'
import { createHistoryPanelPlugin } from '../plugins/builtin/history-panel.js'
import { EditorSessionProvider } from '../session/editor-session-provider.js'
import { useEditor } from '../editor/editor-context.js'
import { useEditorSession } from '../session/editor-session-context.js'
import { EditorProvider } from '../editor/editor-provider.js'
import { VideoImportHost } from './video-import-host.js'
import { I18nProvider, type I18n } from '../../i18n/index.js'
import { activateEditorKeyboardScope, shouldActivateEditorKeyboardScope } from '../editor/editor-keyboard-scope.js'
import { MinimumSizeGuard } from './minimum-size-guard.js'
import { WorkspaceShell } from './workspace-shell.js'
import { placeholderTool } from './placeholder-contributions.js'
import type { ImageProcessor } from '../../processor/index.js'
import type { EditorContextValue } from '../editor/editor-context.js'

/**
 * 内置插件的配置项。
 *
 * ## 为什么需要
 *
 * `EditorWorkspace` 默认会注册 12 个内置插件。`plugins` prop 是**追加**语义
 * （`[...builtin, ...plugins]`），因此 Host 无法通过它来**配置**内置插件——
 * 传一个 `createLayersPanelPlugin({ menu })` 只会注册第二个图层面板。
 *
 * 这里提供按插件配置的通道：内置工厂在构造时读取对应字段。
 */
export interface EditorBuiltinPluginOptions {
  /** 图层右键菜单配置（白名单 + 可见性谓词）。 */
  readonly layersMenu?: import('../plugins/builtin/layer-actions-menu.js').LayerActionsMenuConfig
}

export interface EditorWorkspaceProps {
  engineFactory: EngineFactory
  document: EditorDocument
  plugins?: readonly ReactEditorPlugin[]
  /** 内置插件配置；缺省使用各插件的默认行为。 */
  builtinPluginOptions?: EditorBuiltinPluginOptions
  /**
   * 是否显示参数栏里的内置导出控件，默认显示。
   *
   * Host 在自己的顶栏提供导出面板时应传 `false`：同一能力出现两个入口，
   * 用户无法判断哪个才是"正确"的那个。
   */
  showExportControls?: boolean
  /**
   * 是否显示顶部 Application Menu，默认显示。
   *
   * 与 `showExportControls` 同一条纪律：Host 若自建全局菜单就传 `false`，
   * 否则同一个动作会出现两个入口。
   */
  showMenuBar?: boolean
  /** 菜单读取的动作注册表；缺省是内置注册表（Host 可注入自己的动作）。 */
  actionRegistry?: ActionRegistry
  /**
   * 菜单动作失败的上报出口。
   *
   * 不暴露的话 Host 只能看 console：自己接的日志、toast、诊断面板都收不到动作失败。
   */
  onActionError?(error: unknown, actionId: string): void
  layoutStorage?: LayoutStorage
  className?: string
  theme?: 'dark' | 'light'
  onDiagnostic?(diagnostic: EditorDiagnostic): void
  documents?: readonly EditorDocument[]
  activeDocumentId?: string
  onActiveDocumentChange?(documentId: string): void
  processor?: ImageProcessor
  onEngineReady?(engine: EditorEngine | null): void
  /** 当前工具 id；Mask Editor 用它控制笔刷覆盖层是否拦截指针。 */
  onActiveToolChange?(toolId: string | null): void
  onDocumentChange?(document: EditorDocument): void
  onApplyPatchesReady?(applyPatches: EditorContextValue['applyPatches'] | null): void
  /** WARP-04：宿主注入的候选 provider（缺省 Mock）。 */
  warpCandidateProvider?: import('../warp/warp-candidate-provider.js').WarpCandidateProvider
  hiddenPanelIds?: readonly string[]
  /**
   * SELECT-MASK-OUTPUT-01：Selection→Mask「新文档」输出的宿主接入点。
   * 宿主把传入文档加入自己的 documents 列表并切换；实现方不应产生主文档 History。
   */
  onRequestNewDocument?(document: EditorDocument): void
  /**
   * 用户点了某个文档页签的关闭键。
   *
   * 文档列表归宿主所有，编辑器只报告意图：宿主从自己的 documents 里移除、
   * 选中相邻文档，并在删空时补一份空白文档。
   */
  onRequestCloseDocument?(documentId: string): void
  /** Optional initial layer selection for guided workflows such as the Playground. */
  initialSelection?: readonly string[]
  /**
   * 宿主注入的 locale（i18n 解析顺序第 2 步）。不传时按规范协商：
   * 显式用户选择 → 宿主注入 → 浏览器 locale → 默认 `zh-CN`。
   */
  locale?: string
  /** 宿主共享的 i18n 实例；不传则由 EditorWorkspace 自行创建。 */
  i18n?: I18n
  /** locale 切换后的回调（宿主持久化策略由宿主决定）。 */
  onLocaleChange?(locale: string): void
}

function ShellConnector({
  host,
  layout,
  onDiagnostic,
  documents,
  onSelectDocument,
  onCloseDocument,
  initialViewport,
  onViewportChange,
  onEngineReady,
  onActiveToolChange,
  hiddenPanelIds,
  showExportControls,
  showMenuBar,
  actionRegistry,
  onActionError,
  layerMenu,
}: {
  host: ReactPluginHost
  layout: ReturnType<typeof useWorkspaceLayout>
  onDiagnostic?: (diagnostic: EditorDiagnostic) => void
  documents: readonly EditorDocument[]
  onSelectDocument(documentId: string): void
  /**
   * 关闭页签。
   *
   * 同 `layerMenu`：必须显式声明，否则经由对象展开传入时会被静默丢弃，
   * 表现就是"传了 prop 但按钮不出现"。
   */
  onCloseDocument?(documentId: string): void
  initialViewport?: ViewportState
  onViewportChange(viewport: ViewportState): void
  onEngineReady?(engine: EditorEngine | null): void
  /** 当前工具 id（供 Mask Editor 控制笔刷覆盖层是否接收指针）。 */
  onActiveToolChange?(toolId: string | null): void
  hiddenPanelIds?: readonly string[]
  showExportControls?: boolean
  /** 是否显示顶部 Application Menu（缺省显示）。 */
  showMenuBar?: boolean
  /** 菜单动作注册表（缺省内置）。 */
  actionRegistry?: ActionRegistry
  /** 菜单动作失败的上报出口。 */
  onActionError?(error: unknown, actionId: string): void
  /**
   * 画布右键菜单的裁剪配置。
   *
   * 必须显式声明：经由对象展开传入时 TS 不做多余属性检查，
   * 漏声明会被静默丢弃（`showExportControls` 就这样丢过一次）。
   */
  layerMenu?: LayerActionsMenuConfig
}): React.ReactNode {
  const session = useEditorSession()
  const editor = useEditor()

  useEffect(() => {
    onActiveToolChange?.(editor.activeToolId)
    return () => onActiveToolChange?.(null)
  }, [editor.activeToolId, onActiveToolChange])

  useEffect(() => {
    const engine = session.status.state === 'ready' ? session.status.engine : null
    onEngineReady?.(engine)
    return () => onEngineReady?.(null)
  }, [onEngineReady, session.status])

  const tools = useSyncExternalStore(
    host.tools.subscribe.bind(host.tools),
    host.tools.getSnapshot.bind(host.tools),
  )
  const panels = useSyncExternalStore(
    host.panels.subscribe.bind(host.panels),
    host.panels.getSnapshot.bind(host.panels),
  )
  const visiblePanels = hiddenPanelIds?.length
    ? panels.filter((panel) => !hiddenPanelIds.includes(panel.id))
    : panels

  return (
    <WorkspaceShell
      tools={tools}
      panels={visiblePanels}
      layout={layout}
      session={session}
      onDiagnostic={onDiagnostic}
      documents={documents}
      onSelectDocument={onSelectDocument}
      {...(onCloseDocument ? { onCloseDocument } : {})}
      initialViewport={initialViewport}
      onViewportChange={onViewportChange}
      {...(showExportControls === undefined ? {} : { showExportControls })}
      {...(showMenuBar === undefined ? {} : { showMenuBar })}
      {...(actionRegistry === undefined ? {} : { actionRegistry })}
      {...(onActionError === undefined ? {} : { onActionError })}
      {...(layerMenu === undefined ? {} : { layerMenu })}
    />
  )
}

export function EditorWorkspace({
  engineFactory,
  document,
  plugins,
  builtinPluginOptions,
  showExportControls,
  showMenuBar,
  actionRegistry,
  onActionError,
  layoutStorage,
  className,
  theme,
  onDiagnostic,
  documents,
  activeDocumentId,
  onActiveDocumentChange,
  processor,
  initialSelection,
  locale,
  i18n,
  onLocaleChange,
  onEngineReady,
  onActiveToolChange,
  onDocumentChange,
  onApplyPatchesReady,
  warpCandidateProvider,
  onRequestNewDocument,
  onRequestCloseDocument,
  hiddenPanelIds,
}: EditorWorkspaceProps): React.ReactNode {
  const keyboardScopeId = useId()
  /**
   * 作业作用域与键盘作用域**刻意分开**：两者将来可能分离（例如同一可见工作区
   * 承载多个作业会话）。用独立 `useId()` 生成，不复用 `keyboardScopeId`。
   *
   * 若传入的 processor 已经带了 scope（嵌套 Mask Editor 收到的就是按 mask 子会话
   * 作用域化的视图），则沿用该 scope —— 否则嵌套 provider 会用自己的 id 覆盖它，
   * 使拥有该子会话的 layers-panel 再也无法用原 scope 取消它的作业。
   */
  const generatedJobScopeId = useId()
  const jobScopeId = processor?.jobScopeId ?? generatedJobScopeId
  const availableDocuments = useMemo(
    () => documents && documents.length > 0 ? documents : [document],
    [documents, document],
  )
  const [documentSessions, setDocumentSessions] = useState<Record<string, EditorDocument>>(
    () => Object.fromEntries(availableDocuments.map((item) => [item.id, item])),
  )
  const [viewportSessions, setViewportSessions] = useState<Record<string, ViewportState>>({})

  useEffect(() => {
    setDocumentSessions((current) => {
      let changed = false
      const next = { ...current }
      for (const item of availableDocuments) {
        if (!next[item.id]) {
          next[item.id] = item
          changed = true
        }
      }
      return changed ? next : current
    })
  }, [availableDocuments])

  const [internalActiveId, setInternalActiveId] = useState(document.id)
  const selectedId = activeDocumentId ?? internalActiveId
  const sessionDocuments = availableDocuments.map((item) => documentSessions[item.id] ?? item)
  const activeDocument = sessionDocuments.find((item) => item.id === selectedId)
    ?? sessionDocuments[0]!
  const selectDocument = useCallback((documentId: string): void => {
    setInternalActiveId(documentId)
    onActiveDocumentChange?.(documentId)
  }, [onActiveDocumentChange])
  const rememberDocument = useCallback((nextDocument: EditorDocument): void => {
    setDocumentSessions((current) => current[nextDocument.id] === nextDocument
      ? current
      : { ...current, [nextDocument.id]: nextDocument })
    onDocumentChange?.(nextDocument)
  }, [onDocumentChange])
  const rememberViewport = useCallback((nextViewport: ViewportState): void => {
    setViewportSessions((current) => ({ ...current, [activeDocument.id]: nextViewport }))
  }, [activeDocument.id])
  const storage = layoutStorage ?? defaultStorage
  const layout = useWorkspaceLayout(storage, onDiagnostic)

  const hostRef = useRef<ReactPluginHost | null>(null)
  if (hostRef.current === null) {
    const host = new ReactPluginHost(onDiagnostic ?? noop)
    // 唯一一个没有对应插件的贡献：`placeholderTool`（见 placeholder-contributions.ts）。
    // 因此只有它在这里直连注册。
    host.tools.register(placeholderTool)
    hostRef.current = host
  }
  const host = hostRef.current

  const diagnosticRef = useRef(onDiagnostic)
  diagnosticRef.current = onDiagnostic

  const layersMenu = builtinPluginOptions?.layersMenu

  useEffect(() => {
    const h = hostRef.current!
    // 内置插件在 effect 内构造：它们读取配置（如图层面板的菜单白名单），
    // 若用 useRef 只在首帧构造一次，配置变化不会生效。
    const builtin: ReactEditorPlugin[] = [
      createMoveToolPlugin(),
      createFillToolPlugin(),
      createPenToolPlugin(),
      createPointerToolPlugin(),
      createSamObjectSelectionPlugin(),
      createLayersPanelPlugin({ ...(layersMenu ? { menu: layersMenu } : {}) }),
      createShapeToolsPlugin(),
      createImageToolPlugin(),
      createMaskBrushToolPlugin(),
      createEyedropperToolPlugin(),
      createSelectionToolPlugin(),
      createCropToolPlugin(),
      createPropertiesPanelPlugin(),
      createImageMetadataPanelPlugin(),
      createApngPanelPlugin(),
      createAdjustmentsPanelPlugin(),
      createMasksPanelPlugin(),
      createChannelsPanelPlugin(),
      createHistoryPanelPlugin(),
    ]
    void h.start([...builtin, ...(plugins ?? [])])
    return () => {
      void h.stop()
    }
  }, [plugins, layersMenu])

  return (
    <div
      className={`canvasforge-editor-workspace ${className ?? ''}`.trim()}
      data-theme={theme ?? 'dark'}
      data-canvasforge-workspace-scope={keyboardScopeId}
      onPointerDownCapture={(event) => {
        if (shouldActivateEditorKeyboardScope(event.currentTarget, event.target)) {
          activateEditorKeyboardScope(keyboardScopeId)
        }
      }}
      onFocusCapture={(event) => {
        if (shouldActivateEditorKeyboardScope(event.currentTarget, event.target)) {
          activateEditorKeyboardScope(keyboardScopeId)
        }
      }}
    >
      <MinimumSizeGuard>
        <I18nProvider i18n={i18n} locale={locale} onLocaleChange={onLocaleChange}>
            <EditorSessionProvider
              key={activeDocument.id}
              engineFactory={engineFactory}
              document={activeDocument}
              onDiagnostic={onDiagnostic}
          >
            <EditorProvider
              onRequestNewDocument={onRequestNewDocument}
              key={activeDocument.id}
              engineFactory={engineFactory}
              document={activeDocument}
              processor={processor}
              pluginHost={host}
              initialSelection={initialSelection}
              keyboardScopeId={keyboardScopeId}
              jobScopeId={jobScopeId}
              onDocumentChange={rememberDocument}
              onApplyPatchesReady={onApplyPatchesReady}
              {...(warpCandidateProvider ? { warpCandidateProvider } : {})}
              {...(actionRegistry === undefined ? {} : { actionRegistry })}
              {...(onActionError === undefined ? {} : { onActionError })}
            >
                <VideoImportHost />
              <ShellConnector
                host={host}
                layout={layout}
                onDiagnostic={onDiagnostic}
                documents={sessionDocuments}
                onSelectDocument={selectDocument}
                {...(onRequestCloseDocument ? { onCloseDocument: onRequestCloseDocument } : {})}
                initialViewport={viewportSessions[activeDocument.id]}
                onViewportChange={rememberViewport}
                {...(showExportControls === undefined ? {} : { showExportControls })}
                {...(showMenuBar === undefined ? {} : { showMenuBar })}
                {...(actionRegistry === undefined ? {} : { actionRegistry })}
                {...(onActionError === undefined ? {} : { onActionError })}
                {...(layersMenu === undefined ? {} : { layerMenu: layersMenu })}
                onEngineReady={onEngineReady}
                onActiveToolChange={onActiveToolChange}
                hiddenPanelIds={hiddenPanelIds}
              />
            </EditorProvider>
            </EditorSessionProvider>
        </I18nProvider>
      </MinimumSizeGuard>
    </div>
  )
}

/*
 * 默认用 localStorage：面板顺序、折叠状态、栏宽都属于"用户对界面的偏好"，
 * 刷新后消失等于每次打开都要重新摆一遍。环境不支持时退回内存存储（仅当次有效）。
 */
const defaultStorage: LayoutStorage = (() => {
  const local = resolveLocalStorage()
  return local ? new LocalStorageLayoutStorage(local) : new MemoryLayoutStorage()
})()

function noop(): void {}
