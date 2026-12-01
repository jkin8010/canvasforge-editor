/**
 * MCP 工具：图层操作。
 *
 * 只开放有界枚举（矩形 / 椭圆 / 三角形 / 线条 / 多边形 / 文本），
 * 不接受任意命令、脚本或像素写入——新增形状是加一个枚举值与一个映射，不是开一个口子。
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

import type { EditorDocument } from '../../core/index.js'
import type { DocumentPatch } from '../../engine/types.js'
import type { EditorToolState } from './document.js'

const json = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
})
const fail = (message: string) => ({
  isError: true,
  content: [{ type: 'text' as const, text: message }],
})

type Layer = EditorDocument['layers'][string]

const BASE_TRANSFORM = {
  scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0,
  flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
}

type ShapeKindInput = 'rect' | 'ellipse' | 'triangle' | 'line' | 'polygon'

/** MCP 的 kind 名 → 文档里的 shape 名。用表而不是三元链：再加形状只改这一处。 */
const SHAPE_BY_KIND: Record<ShapeKindInput, 'rectangle' | 'ellipse' | 'triangle' | 'line' | 'polygon'> = {
  rect: 'rectangle',
  ellipse: 'ellipse',
  triangle: 'triangle',
  line: 'line',
  polygon: 'polygon',
}

function makeLayer(input: {
  id: string
  kind: 'rect' | 'ellipse' | 'triangle' | 'line' | 'polygon' | 'text'
  name: string
  x: number
  y: number
  width: number
  height: number
  color: string
  text?: string
}): Layer {
  const common = {
    id: input.id,
    name: input.name,
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal' as const,
    size: { width: input.width, height: input.height },
    transform: { ...BASE_TRANSFORM, x: input.x, y: input.y },
  }
  if (input.kind === 'text') {
    return {
      ...common,
      type: 'text',
      text: input.text ?? '文本',
      fontFamily: 'sans-serif',
      fontSize: 24,
      fill: { kind: 'solid', color: input.color },
      align: 'left',
    } as Layer
  }
  return {
    ...common,
    type: 'shape',
    shape: SHAPE_BY_KIND[input.kind as ShapeKindInput],
    fill: { kind: 'solid', color: input.color },
    // 线条默认给一点厚度：尺寸完全由外部决定时，0 厚度会渲染成一无所有的图。
    ...(input.kind === 'line' ? { strokeWidth: 2 } : {}),
  } as Layer
}

export function registerLayerTools(server: McpServer, state: EditorToolState): void {
  server.registerTool(
    'editor_add_layer',
    {
      title: '新建图层',
      description: '在文档中新建一个矩形、椭圆或文本图层。返回新图层 id 与 revision。',
      inputSchema: {
        kind: z
    .enum(['rect', 'ellipse', 'triangle', 'line', 'polygon', 'text'])
    .describe('图层类型；triangle/line/polygon 与客户端形状组一致'),
        name: z.string().optional().describe('图层名，默认按类型命名'),
        x: z.number().optional().describe('左上角 x，默认 0'),
        y: z.number().optional().describe('左上角 y，默认 0'),
        width: z.number().positive().optional().describe('宽度，默认 120'),
        height: z.number().positive().optional().describe('高度，默认 120'),
        color: z.string().optional().describe('填充色，默认 #3388ff'),
        text: z.string().optional().describe('文本内容，仅 kind=text 时有效'),
        expectedRevision: z.number().int().optional().describe('传入则校验 revision，避免覆盖他人改动'),
      },
    },
    async (args) => {
      try {
        if (!state.session) return fail('NO_DOCUMENT: 请先调用 editor_open_document')
        const id = 'layer-' + Math.random().toString(36).slice(2, 10)
        const layer = makeLayer({
          id,
          kind: args.kind,
          name: args.name ?? args.kind,
          x: args.x ?? 0,
          y: args.y ?? 0,
          width: args.width ?? 120,
          height: args.height ?? 120,
          color: args.color ?? '#3388ff',
          text: args.text,
        })
        const patches: DocumentPatch[] = [
          { op: 'add', path: ['layers', id], value: layer },
          {
            op: 'replace',
            path: ['rootLayerIds'],
            value: [...state.session.document.rootLayerIds, id],
          },
        ]
        const result = state.session.applyPatches(patches, args.expectedRevision)
        return json({ layerId: id, revision: result.revision })
      } catch (error) {
        return fail((error as Error).message)
      }
    },
  )

  server.registerTool(
    'editor_update_layer',
    {
      title: '修改图层',
      description: '修改图层的可见性、透明度或位置。只改传入的字段。',
      inputSchema: {
        layerId: z.string().describe('目标图层 id'),
        visible: z.boolean().optional(),
        opacity: z.number().min(0).max(1).optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        expectedRevision: z.number().int().optional(),
      },
    },
    async (args) => {
      try {
        if (!state.session) return fail('NO_DOCUMENT: 请先调用 editor_open_document')
        const doc = state.session.document
        const layer = doc.layers[args.layerId]
        if (!layer) return fail('LAYER_NOT_FOUND: ' + args.layerId)

        const patches: DocumentPatch[] = []
        if (args.visible !== undefined) {
          patches.push({ op: 'replace', path: ['layers', args.layerId, 'visible'], value: args.visible })
        }
        if (args.opacity !== undefined) {
          patches.push({ op: 'replace', path: ['layers', args.layerId, 'opacity'], value: args.opacity })
        }
        if (args.x !== undefined) {
          patches.push({ op: 'replace', path: ['layers', args.layerId, 'transform', 'x'], value: args.x })
        }
        if (args.y !== undefined) {
          patches.push({ op: 'replace', path: ['layers', args.layerId, 'transform', 'y'], value: args.y })
        }
        if (patches.length === 0) return json({ revision: state.session.revision, changed: false })

        const result = state.session.applyPatches(patches, args.expectedRevision)
        return json({ revision: result.revision, changed: result.changed })
      } catch (error) {
        return fail((error as Error).message)
      }
    },
  )
}
