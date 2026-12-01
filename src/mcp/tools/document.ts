/**
 * MCP 工具：文档级操作。
 *
 * 返回给模型的一律是**摘要**，不返回像素字节、绝对路径或内部对象。
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

import { HeadlessEditorSession } from '../session.js'
import type { WorkspaceGuard } from '../workspace.js'
import type { EditorMcpMode } from '../server.js'
import type { EditorImageProvider } from '../providers.js'

export interface EditorToolState {
  session: HeadlessEditorSession | null
  guard: WorkspaceGuard | null
  mode: EditorMcpMode
  /** 图像能力 provider；未注入时提案类工具返回 PROVIDER_UNAVAILABLE。 */
  provider: EditorImageProvider | null
}

const json = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
})

const fail = (message: string) => ({
  isError: true,
  content: [{ type: 'text' as const, text: message }],
})

function requireSession(state: EditorToolState): HeadlessEditorSession {
  if (!state.session) throw new Error('NO_DOCUMENT: 请先调用 editor_open_document')
  return state.session
}

export function registerDocumentTools(server: McpServer, state: EditorToolState): void {
  server.registerTool(
    'editor_open_document',
    {
      title: '打开文档',
      description:
        '新建空白画布，或从序列化的工程 manifest 恢复。返回画布尺寸与 revision。',
      inputSchema: {
        width: z.number().int().min(1).max(16384).optional().describe('新建画布的宽度，默认 512'),
        height: z.number().int().min(1).max(16384).optional().describe('新建画布的高度，默认 512'),
        background: z.string().optional().describe('背景色，CSS 颜色字符串'),
        manifest: z.string().optional().describe('已有工程的序列化内容；提供时忽略 width/height'),
        path: z.string().optional().describe('工作区内的工程文件路径；提供时从文件打开'),
      },
    },
    async (args) => {
      try {
        if (args.path) {
          if (!state.guard) return fail('WORKSPACE_REQUIRED: 需要以 --workspace 启动才能按路径打开')
          state.session = await HeadlessEditorSession.openFromFile(state.guard, args.path)
        } else {
          state.session = await HeadlessEditorSession.open({
            width: args.width,
            height: args.height,
            background: args.background,
            manifest: args.manifest,
          })
        }
        const doc = state.session.document
        return json({
          documentId: doc.id,
          canvas: { width: doc.canvas.width, height: doc.canvas.height },
          revision: state.session.revision,
          layerCount: doc.rootLayerIds.length,
        })
      } catch (error) {
        return fail((error as Error).message)
      }
    },
  )

  server.registerTool(
    'editor_get_context',
    {
      title: '读取上下文',
      description: '返回当前文档的 revision、画布尺寸、图层数与可用操作列表。',
      inputSchema: {},
    },
    async () => {
      try {
        const session = requireSession(state)
        const doc = session.document
        return json({
          documentId: doc.id,
          revision: session.revision,
          canvas: { width: doc.canvas.width, height: doc.canvas.height },
          layerCount: Object.keys(doc.layers).length,
          rootLayerIds: doc.rootLayerIds,
          canUndo: session.canUndo,
          canRedo: session.canRedo,
          operationIds: [
            'editor_open_document',
            'editor_get_context',
            'editor_list_layers',
            'editor_add_layer',
            'editor_update_layer',
            'editor_save',
          ],
        })
      } catch (error) {
        return fail((error as Error).message)
      }
    },
  )

  server.registerTool(
    'editor_list_layers',
    {
      title: '列出图层',
      description: '返回图层摘要（id / 名称 / 类型 / 可见性 / 位置 / 尺寸），不含像素。',
      inputSchema: {},
    },
    async () => {
      try {
        const session = requireSession(state)
        const doc = session.document
        const layers = Object.values(doc.layers).map((layer) => ({
          id: layer.id,
          name: layer.name,
          type: layer.type,
          parentId: layer.parentId,
          visible: layer.visible,
          opacity: layer.opacity,
          x: layer.transform.x,
          y: layer.transform.y,
          width: layer.size.width,
          height: layer.size.height,
        }))
        return json({ revision: session.revision, layers })
      } catch (error) {
        return fail((error as Error).message)
      }
    },
  )

  server.registerTool(
    'editor_save',
    {
      title: '保存工程',
      description:
        '保存工程。不带 path 时返回 manifest 字符串；带 path 时写入工作区，仅 direct 模式允许。',
      inputSchema: {
        path: z.string().optional().describe('工作区内的目标文件路径；需要 direct 模式'),
      },
    },
    async (args) => {
      try {
        const session = requireSession(state)
        if (args.path) {
          if (!state.guard) return fail('WORKSPACE_REQUIRED: 需要以 --workspace 启动才能写文件')
          if (state.mode !== 'direct') return fail('MODE_DENIED: 写文件需要以 --mode direct 启动')
          const saved = await session.saveToFile(state.guard, args.path)
          return json({ revision: session.revision, saved })
        }
        const manifest = await session.serialize()
        return json({ revision: session.revision, bytes: manifest.length, manifest })
      } catch (error) {
        return fail((error as Error).message)
      }
    },
  )
}
