export type {
  EditorDiagnostic,
  EditorDiagnosticCategory,
  LayoutStorage,
  PanelDefinition,
  PanelProps,
  ReactEditorPlugin,
  ReactPluginSetupContext,
  ToolIconProps,
  ToolOptionsProps,
  ToolPresentationDefinition,
  WorkspaceLayout,
  WorkspaceLayoutController,
} from './types.js'

export {
  MemoryLayoutStorage,
  createDefaultWorkspaceLayout,
  normalizeWorkspaceLayout,
  useWorkspaceLayout,
  WORKSPACE_LAYOUT_KEY,
} from './layout/index.js'

export {
  EditorSessionProvider,
  useEditorSession,
} from './session/index.js'
export type {
  EditorSessionProviderProps,
  EditorSessionStatus,
  EditorSessionValue,
} from './session/index.js'

export { EditorProvider, useEditor } from './editor/index.js'
export type { EditorContextValue } from './editor/index.js'

/**
 * 统一 Action 层：菜单、未来的命令面板与快捷键分发共用同一份动作定义。
 */
export * from './actions/index.js'

export { EditorWorkspace, type EditorWorkspaceProps, type EditorBuiltinPluginOptions } from './workspace/index.js'
/**
 * 菜单与菜单模型：Host 传 `showMenuBar={false}` 自建顶栏时，仍要能用同一份菜单模型
 * 与同一个 MenuBar（否则"两个入口"没消掉，只是搬到了 Host 里自己抄一遍）。
 */
export {
  MenuBar,
  APPLICATION_MENUS,
  collectMenuActionIds,
  type MenuBarProps,
  type ApplicationMenu,
  type ApplicationMenuItem,
  type MenuActionItem,
  type MenuSeparatorItem,
} from './workspace/index.js'
export * from './fonts/font-catalog.js'
export * from './fonts/font-loader.js'
export { PanelErrorBoundary } from './workspace/index.js'

export * from './agent/index.js'

// 插件工厂与配置类型：Host 组装工作区需要（此前未导出，导致外部无法定制面板）。
export * from './plugins/index.js'

/**
 * 文档导出（PNG）。
 *
 * 此前未导出：Host 无法自行调用导出，只能用编辑器内部的按钮。
 * 补齐后 Host 可以在自己的顶栏/菜单里提供导出入口。
 */
export {
  exportDocument,
  exportDocumentPng,
  exportDocumentFileName,
  type ExportDocumentInput,
  type ExportDocumentResult,
  type ExportDocumentBackground,
  type ExportFormat,
} from './export/export-document.js'
export { exportAnimatedPng, type AnimatedPngInput, type AnimatedPngResult } from './export/apng-document-export.js'
export { exportAnimatedWebp, muxAnimatedWebp, type AnimatedWebpResult } from './export/animated-webp.js'

/**
 * 导出面板的选项模型。
 *
 * 格式、压缩档位、扩展名、文件名模板、背景映射都在这里定义一次；
 * Host 只渲染控件，不再各自维护一份语义。
 */
export {
  DEFAULT_EXPORT_OPTIONS,
  FILE_NAME_TOKENS,
  describeExportError,
  exportExtensionFor,
  exportQualityFor,
  isExportQualityEffective,
  renderExportFileName,
  safeExportFileName,
  toExportBackground,
  type ExportBackgroundChoice,
  type ExportOptions,
  type ExportQuality,
} from './export/export-options.js'

/**
 * `.mopng` 工程文件 ↔ 编辑器文档的纯函数转换。
 *
 * 容器本身（ZIP + 清单 + 校验和）由 Rust 打包/解开；这两个函数只负责
 * 编辑器文档与 PackRequest / Unpack 结果之间的字段映射，Host 不必自己推导。
 */
export {
  buildPackRequest,
  applyUnpackedProject,
  projectErrorNoticeKey,
  type BuildPackRequestResult,
  type ApplyUnpackedProjectResult,
  type ProjectExtras,
} from './project/project-document.js'

/**
 * 画布在服务端的存储封装（format + version）。
 *
 * 新旧画布靠它区分：不是这层封装的就是旧 Fabric 数据，由 Host 转入 legacy 迁移。
 */
export {
  CANVAS_PAYLOAD_FORMAT,
  CANVAS_PAYLOAD_VERSION,
  isCanvasPayload,
  parseCanvasPayload,
  serializeCanvasPayload,
  type CanvasPayload,
} from './project/canvas-payload.js'
