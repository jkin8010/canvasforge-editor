/**
 * MCP-SRV-01 / M7：把文档渲染成 PNG 交出去。
 *
 * 这是「MCP 真的出图」的落点：文档 → 图层摘要 → Rust 合成 → PNG。
 *
 * 诚实边界：渲染请求由 `src/core/render/render-request.ts` 构造，支持 image / shape / text 三类图层
 * （文本需要调用方提供字体）。遇到蒙版、混合模式等不支持的层，**明确报错并列出**，而不是悄悄跳过——
 * 悄悄跳过会让调用方拿到一张"少了东西"的图却以为成功。
 */

import { readFile, writeFile } from 'node:fs/promises'

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

import { buildRenderRequest } from '../../core/render/render-request.js'
import {
  exportGifFromFrames, renderDocumentToPng,
  type RenderLayerSpec, type RenderRequestSpec,
} from '../render.js'
import type { EditorToolState } from './document.js'

const json = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
})
const fail = (message: string) => ({
  isError: true,
  content: [{ type: 'text' as const, text: message }],
})

/**
 * 渲染请求构造的唯一实现在 core（客户端与 MCP 共用）。
 * 之前这里有一份副本，两份一旦分叉就会出现「MCP 少画一层」这类只有出图才发现的问题。
 */
type BuildOutcome = { readonly request?: RenderRequestSpec; readonly unsupported: readonly string[] }


export function registerRenderTools(server: McpServer, state: EditorToolState): void {
  server.registerTool(
    'editor_export_png',
    {
      title: '导出 PNG',
      description:
        '把当前文档的图片图层合成为 PNG。带 path 时写入工作区（需 direct 模式），否则返回 base64。',
      inputSchema: {
        path: z.string().optional().describe('工作区内的目标路径；需要以 --workspace 且 --mode direct 启动'),
        fontPath: z.string().optional().describe('工作区内的 TTF/OTF 路径；渲染文本图层时必需（渲染器不内嵌字体）'),
      },
    },
    async (args) => {
      try {
        if (!state.session) return fail('NO_DOCUMENT: 请先调用 editor_open_document')

        let fontBase64: string | undefined
        if (args.fontPath) {
          if (!state.guard) return fail('WORKSPACE_REQUIRED: 需要以 --workspace 启动才能读取字体文件')
          const fontTarget = state.guard.resolve(args.fontPath)
          fontBase64 = (await readFile(fontTarget)).toString('base64')
        }

        const built = buildRenderRequest(state.session.document, { fontBase64 })
        if (!built.request) {
          return fail(
            'UNSUPPORTED_LAYER: 渲染器目前只合成图片图层，以下图层无法渲染：' +
              built.unsupported.join(', '),
          )
        }

        const result = await renderDocumentToPng(built.request)
        if (!result.ok) return fail(result.code + ': ' + result.message)

        if (args.path) {
          if (!state.guard) return fail('WORKSPACE_REQUIRED: 需要以 --workspace 启动才能写文件')
          if (state.mode !== 'direct') return fail('MODE_DENIED: 写文件需要以 --mode direct 启动')
          const target = state.guard.resolve(args.path)
          const bytes = Buffer.from(result.pngBase64, 'base64')
          await writeFile(target, bytes)
          return json({
            revision: state.session.revision,
            saved: { path: target, bytes: bytes.length },
          })
        }

        return json({
          revision: state.session.revision,
          width: built.request.width,
          height: built.request.height,
          byteSize: Math.floor((result.pngBase64.length * 3) / 4),
          pngBase64: result.pngBase64,
        })
      } catch (error) {
        return fail((error as Error).message)
      }
    },
  )

  server.registerTool(
    'editor_export_gif',
    {
      title: '导出 GIF',
      description:
        '把若干帧 PNG 合成为 GIF。GIF 有 256 色与 1 位透明的固有限制，转换有损；APNG 兼容性更好时应优先用 APNG。',
      inputSchema: {
        frames: z
          .array(
            z.object({
              pngBase64: z.string().describe('该帧的 PNG base64'),
              delayMs: z.number().int().min(10).max(65535).optional().describe('显示时长（毫秒），默认 100'),
            }),
          )
          .min(1)
          .describe('帧序列；所有帧尺寸必须一致'),
        path: z.string().optional().describe('工作区内的目标路径；需要 --workspace 且 --mode direct'),
        repeat: z.boolean().optional().describe('是否无限循环，默认 true'),
        quality: z.number().int().min(1).max(30).optional().describe('调色板量化速度档位，越大越快颜色越差'),
      },
    },
    async (args) => {
      try {
        const frames = args.frames.map((frame) => ({
          pngBase64: frame.pngBase64,
          ...(frame.delayMs === undefined ? {} : { delayMs: frame.delayMs }),
        }))

        const result = await exportGifFromFrames(frames, {
          repeat: args.repeat,
          quality: args.quality,
        })
        if (!result.ok) return fail(result.code + ': ' + result.message)

        if (args.path) {
          if (!state.guard) return fail('WORKSPACE_REQUIRED: 需要以 --workspace 启动才能写文件')
          if (state.mode !== 'direct') return fail('MODE_DENIED: 写文件需要以 --mode direct 启动')
          const target = state.guard.resolve(args.path)
          const bytes = Buffer.from(result.gifBase64, 'base64')
          await writeFile(target, bytes)
          return json({
            frameCount: result.frameCount,
            saved: { path: target, bytes: bytes.length },
          })
        }

        return json({
          frameCount: result.frameCount,
          byteSize: result.byteSize,
          gifBase64: result.gifBase64,
        })
      } catch (error) {
        return fail((error as Error).message)
      }
    },
  )
}
