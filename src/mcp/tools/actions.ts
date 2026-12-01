/**
 * MCP 工具：设计动作。
 *
 * 与「直接发补丁」的区别：
 * - 补丁是**结果**（把 x 从 10 改成 20），动作是**意图**（左对齐）；
 * - 动作可枚举，所以 AI 可以「先看看有什么可选」再决定，而不是猜一个数值；
 * - 动作的 expand 是纯函数，预览与应用必然一致。
 *
 * 两条工具都要求目标图层明确（layerIds），因为 headless 会话没有「用户选中了什么」——
 * 这符合 gap 策略里「不知道就问，不猜」。
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

import { findCandidate, listCandidates, type DesignActionContext } from '../../core/actions/types.js'
import type { EditorToolState } from './document.js'

const json = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
})
const fail = (message: string) => ({
  isError: true,
  content: [{ type: 'text' as const, text: message }],
})

function contextFor(
  state: EditorToolState,
  layerIds?: readonly string[],
  referenceLayerId?: string,
): DesignActionContext {
  const document = state.session!.document
  return {
    document,
    selection: layerIds ?? document.rootLayerIds,
    ...(referenceLayerId ? { referenceLayerId } : {}),
  }
}

export function registerActionTools(server: McpServer, state: EditorToolState): void {
  server.registerTool(
    'editor_list_actions',
    {
      title: '列出可用动作',
      description:
        '列出当前文档上可执行的设计动作（语义化操作，如「左对齐」「放大字号」）。不传 layerIds 时以顶层图层为目标。',
      inputSchema: {
        layerIds: z.array(z.string()).optional().describe('目标图层；缺省为全部顶层图层'),
        referenceLayerId: z
          .string()
          .optional()
          .describe('参照图层（用于「对齐到参考」类动作）；缺省则这类动作不出现'),
      },
    },
    async (args) => {
      try {
        if (!state.session) return fail('NO_DOCUMENT: 请先调用 editor_open_document')
        const context = contextFor(state, args.layerIds, args.referenceLayerId)
        const candidates = listCandidates(context)
        return json({
          revision: state.session.revision,
          selection: context.selection,
          actions: candidates.map((candidate) => ({
            kind: candidate.kind,
            label: candidate.label,
            description: candidate.description,
            patchCount: candidate.expand(context).length,
          })),
        })
      } catch (error) {
        return fail((error as Error).message)
      }
    },
  )

  server.registerTool(
    'editor_apply_action',
    {
      title: '应用动作',
      description:
        '应用一个设计动作。动作会展开成具体补丁后一次性提交，因此是一次可撤销的改动。',
      inputSchema: {
        kind: z.string().describe('动作族，例如 align-to-canvas'),
        label: z.string().describe('候选标签，例如 左对齐'),
        layerIds: z.array(z.string()).optional().describe('目标图层；缺省为全部顶层图层'),
        referenceLayerId: z.string().optional().describe('参照图层；缺省则参照类动作不可用'),
        expectedRevision: z.number().int().optional(),
      },
    },
    async (args) => {
      try {
        if (!state.session) return fail('NO_DOCUMENT: 请先调用 editor_open_document')
        const context = contextFor(state, args.layerIds, args.referenceLayerId)
        const candidate = findCandidate(context, args.kind, args.label)
        if (!candidate) {
          // 不猜：明确告知可选范围，让调用方重选。
          const available = listCandidates(context).map((entry) => entry.kind + '/' + entry.label)
          return fail(
            'ACTION_NOT_FOUND: ' + args.kind + '/' + args.label + '；当前可用：' + (available.join(', ') || '（无）'),
          )
        }
        const patches = candidate.expand(context)
        if (patches.length === 0) {
          return json({ revision: state.session.revision, changed: false, applied: 0 })
        }
        const result = state.session.applyPatches(patches, args.expectedRevision)
        return json({
          revision: result.revision,
          changed: result.changed,
          applied: patches.length,
          description: candidate.description,
        })
      } catch (error) {
        return fail((error as Error).message)
      }
    },
  )
}
