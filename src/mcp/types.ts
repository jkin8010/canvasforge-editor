/**
 * MCP 装配共享类型。
 *
 * 单独成文件是为了断开 server.ts ↔ tools/document.ts 的类型环：
 * 工具只依赖这里的形状，不再反向引用装配器。
 */

import type { HeadlessEditorSession } from './session.js'
import type { WorkspaceGuard } from './workspace.js'
import type { EditorImageProvider } from './providers.js'

/** 默认 proposal：只提案、不落盘；direct：额外允许 save 写工作区内的文件。 */
export type EditorMcpMode = 'proposal' | 'direct'

export interface EditorToolState {
  session: HeadlessEditorSession | null
  guard: WorkspaceGuard | null
  mode: EditorMcpMode
  /** 图像能力 provider；未注入时提案类工具返回 PROVIDER_UNAVAILABLE。 */
  provider: EditorImageProvider | null
}
