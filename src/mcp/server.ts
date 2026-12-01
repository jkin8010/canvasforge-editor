/**
 * MCP-SRV-01 / M2-M3：服务端装配。
 *
 * 只做装配：注册工具、解析模式与工作区，不绑定传输。
 * 传输由 bin/editor-mcp.mjs（stdio）或其他宿主按需接入。
 *
 * 模式（M3）：
 * - `proposal`（默认）：文档改动只在内存中，save 返回 manifest 字符串，不落盘；
 * - `direct`：额外允许 save 写文件，且路径必须落在 --workspace 之内。
 *
 * 读文件（open by path）两种模式都允许，但同样受 workspace 约束。
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'

import { registerBuiltinDesignActions } from '../core/actions/builtin/index.js'

let builtinActionsRegistered = false
function registerBuiltinDesignActionsOnce(): void {
  if (builtinActionsRegistered) return
  registerBuiltinDesignActions()
  builtinActionsRegistered = true
}

import { registerDocumentTools, type EditorToolState } from './tools/document.js'
import { registerLayerTools } from './tools/layers.js'
import { registerAssetTools } from './tools/assets.js'
import { registerRenderTools } from './tools/render.js'
import { registerActionTools } from './tools/actions.js'
import { registerProposalTools } from './tools/proposals.js'
import type { EditorImageProvider } from './providers.js'
import { createWorkspaceGuard } from './workspace.js'

export type EditorMcpMode = 'proposal' | 'direct'

export interface EditorMcpServerOptions {
  readonly name?: string
  readonly version?: string
  /** 启动时声明的工作区根目录；不填则禁用一切文件读写。 */
  readonly workspace?: string
  /** 默认 proposal：只提案、不落盘。 */
  readonly mode?: EditorMcpMode
  /** 可选图像能力 provider；不注入时提案类工具返回 PROVIDER_UNAVAILABLE。 */
  readonly provider?: EditorImageProvider
}

export interface EditorMcpServerHandle {
  readonly server: McpServer
  readonly state: EditorToolState
  readonly mode: EditorMcpMode
}

export function createEditorMcpServer(options: EditorMcpServerOptions = {}): EditorMcpServerHandle {
  const server = new McpServer({
    name: options.name ?? '@jkin8010/canvasforge-editor',
    version: options.version ?? '0.0.0',
  })
  // 内置动作必须在会话可用前注册一次；重复注册会被注册表拒绝。
  registerBuiltinDesignActionsOnce()
  const mode = options.mode ?? 'proposal'
  const state: EditorToolState = {
    session: null,
    guard: options.workspace ? createWorkspaceGuard(options.workspace) : null,
    mode,
    provider: options.provider ?? null,
  }
  registerDocumentTools(server, state)
  registerLayerTools(server, state)
  registerAssetTools(server, state)
  registerRenderTools(server, state)
  registerActionTools(server, state)
  registerProposalTools(server, state)
  return { server, state, mode }
}
