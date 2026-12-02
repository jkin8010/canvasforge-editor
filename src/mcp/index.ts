/**
 * MCP 入口：供宿主按需装配。
 *
 * 传输与进程启动在 bin/editor-mcp.mjs，本入口只导出装配函数与类型，
 * 避免 import 本模块时产生 stdio 副作用。
 */

export { createEditorMcpServer } from './server.js'
export type { EditorMcpServerOptions, EditorMcpServerHandle } from './server.js'
export type { EditorMcpMode, EditorToolState } from './types.js'
export { HeadlessEditorSession } from './session.js'
export type { HeadlessSessionOpenOptions, ApplyResult } from './session.js'
export {
  PROVIDER_UNAVAILABLE,
  PROVIDER_FAILED,
  JOB_NOT_FOUND,
} from './providers.js'
export type {
  EditorImageProvider,
  CutoutInput,
  CutoutResult,
  MaskRefineInput,
  MaskRefineResult,
  ProviderProposal,
  ProviderErrorCode,
} from './providers.js'
