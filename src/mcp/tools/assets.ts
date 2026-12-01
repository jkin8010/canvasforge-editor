/**
 * MCP-SRV-01 / M6：图片导入与资产导出。
 *
 * 没有这两个工具，MCP 端只能画矩形和椭圆——无法把真实图片放进画布。
 *
 * 两个刻意的取舍：
 * 1. **只支持 PNG**：尺寸解析复用纯 TypeScript 的 `parsePngIhdr`，不引入解码器，
 *    也不加载 wasm。其他格式明确返回 `UNSUPPORTED_IMAGE`，不猜。
 * 2. **资产用 data URL 内联**：headless 没有 IndexedDB，`local` 源存不进去；
 *    data URL 是唯一能在无宿主环境下往返的表示。
 */

import { readFile } from 'node:fs/promises'

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

import type { DocumentAsset, EditorDocument } from '../../core/index.js'
import type { DocumentPatch } from '../../engine/types.js'
import { parsePngIhdr, parsePngIhdrFromDataUrl } from '../../processor/png-ihdr.js'
import type { EditorToolState } from './document.js'

const json = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
})
const fail = (message: string) => ({
  isError: true,
  content: [{ type: 'text' as const, text: message }],
})

const BASE_TRANSFORM = {
  scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0,
  flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
}

function randomId(prefix: string): string {
  return prefix + '-' + Math.random().toString(36).slice(2, 10)
}

function bytesToDataUrl(bytes: Uint8Array): string {
  return 'data:image/png;base64,' + Buffer.from(bytes).toString('base64')
}

export function registerAssetTools(server: McpServer, state: EditorToolState): void {
  server.registerTool(
    'editor_import_image',
    {
      title: '导入图片',
      description: '从工作区文件或 data URL 导入一张 PNG，作为新的图片图层。目前只支持 PNG。',
      inputSchema: {
        path: z.string().optional().describe('工作区内的 PNG 路径；需要以 --workspace 启动'),
        dataUrl: z.string().optional().describe('data:image/png;base64,... 形式的内联图片'),
        name: z.string().optional().describe('图层名，默认用文件名'),
        x: z.number().optional().describe('左上角 x，默认 0'),
        y: z.number().optional().describe('左上角 y，默认 0'),
        expectedRevision: z.number().int().optional(),
      },
    },
    async (args) => {
      try {
        if (!state.session) return fail('NO_DOCUMENT: 请先调用 editor_open_document')
        if (!args.path && !args.dataUrl) return fail('IMAGE_SOURCE_REQUIRED: 需要 path 或 dataUrl')

        let dataUrl = args.dataUrl
        let sourceName = args.name
        if (!dataUrl && args.path) {
          if (!state.guard) return fail('WORKSPACE_REQUIRED: 需要以 --workspace 启动才能按路径导入')
          const target = state.guard.resolve(args.path)
          const bytes = new Uint8Array(await readFile(target))
          if (!parsePngIhdr(bytes)) return fail('UNSUPPORTED_IMAGE: 目前只支持 PNG（无法解析 IHDR）')
          dataUrl = bytesToDataUrl(bytes)
          sourceName = sourceName ?? target.split('/').pop()
        }

        const header = parsePngIhdrFromDataUrl(dataUrl as string)
        if (!header) return fail('UNSUPPORTED_IMAGE: 目前只支持 PNG（data URL 无法解析 IHDR）')

        const assetId = randomId('asset')
        const layerId = randomId('layer')
        const asset: DocumentAsset = {
          id: assetId,
          kind: 'image',
          mimeType: 'image/png',
          source: { kind: 'data', data: dataUrl as string },
          width: header.width,
          height: header.height,
        }
        const layer = {
          id: layerId,
          type: 'image' as const,
          assetId,
          name: sourceName ?? 'image',
          parentId: null,
          visible: true,
          locked: false,
          opacity: 1,
          blendMode: 'normal' as const,
          size: { width: header.width, height: header.height },
          transform: { ...BASE_TRANSFORM, x: args.x ?? 0, y: args.y ?? 0 },
        } as EditorDocument['layers'][string]

        const patches: DocumentPatch[] = [
          { op: 'add', path: ['assets', assetId], value: asset },
          { op: 'add', path: ['layers', layerId], value: layer },
          {
            op: 'replace',
            path: ['rootLayerIds'],
            value: [...state.session.document.rootLayerIds, layerId],
          },
        ]
        const result = state.session.applyPatches(patches, args.expectedRevision)
        return json({
          assetId,
          layerId,
          width: header.width,
          height: header.height,
          revision: result.revision,
        })
      } catch (error) {
        return fail((error as Error).message)
      }
    },
  )

  server.registerTool(
    'editor_export_asset',
    {
      title: '导出资产',
      description: '返回内联资产的原始字节（base64），供调用方落盘或转发。',
      inputSchema: {
        assetId: z.string().describe('资产 id'),
      },
    },
    async (args) => {
      try {
        if (!state.session) return fail('NO_DOCUMENT: 请先调用 editor_open_document')
        const asset = state.session.document.assets[args.assetId]
        if (!asset) return fail('ASSET_NOT_FOUND: ' + args.assetId)
        if (asset.source.kind !== 'data') {
          return fail('ASSET_NOT_INLINE: 仅支持内联（data URL）资产，当前来源为 ' + asset.source.kind)
        }
        const base64 = asset.source.data.replace(/^data:[^;]+;base64,/, '')
        return json({
          assetId: asset.id,
          mimeType: asset.mimeType,
          width: asset.width ?? null,
          height: asset.height ?? null,
          byteSize: Math.floor((base64.length * 3) / 4),
          bytesBase64: base64,
        })
      } catch (error) {
        return fail((error as Error).message)
      }
    },
  )
}
