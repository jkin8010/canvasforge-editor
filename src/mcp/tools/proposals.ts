/**
 * MCP 工具：provider 提案（抠图 / 蒙版细化 / 任务查询 / 拒绝提案）。
 *
 * 契约要点：
 * 1. 提案不改文档：工具只把 provider 的 proposal 记录下来并回显。
 * 2. 未注入 provider 时返回稳定错误码 PROVIDER_UNAVAILABLE（isError: true），不抛异常。
 * 3. 四个工具都接受可选 expectedRevision，与 session revision 不一致时返回 STALE_REVISION。
 * 4. 提案登记表挂在 state 上（WeakMap），不污染既有 6 个工具的状态字段。
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

import {
  JOB_NOT_FOUND,
  PROVIDER_FAILED,
  PROVIDER_UNAVAILABLE,
  type CutoutInput,
  type CutoutResult,
  type EditorImageProvider,
  type MaskRefineInput,
  type MaskRefineResult,
} from '../providers.js'
import type { EditorToolState } from './document.js'

const json = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
})

const fail = (message: string) => ({
  isError: true,
  content: [{ type: 'text' as const, text: message }],
})

export type ProposalKind = 'cutout' | 'mask_refine'
export type ProposalStatus = 'pending' | 'rejected'

/** 已登记的提案，等价于一个轻量 job。 */
export interface ProposalRecord {
  readonly proposalId: string
  readonly kind: ProposalKind
  readonly summary: string
  readonly previewAssetRef?: string
  /** 生成提案时的文档 revision，供后续语义校验。 */
  readonly revision: number
  status: ProposalStatus
  readonly createdAt: number
}

interface ProposalStore {
  readonly records: Map<string, ProposalRecord>
  seq: number
}

const stores = new WeakMap<EditorToolState, ProposalStore>()

function storeFor(state: EditorToolState): ProposalStore {
  const existing = stores.get(state)
  if (existing) return existing
  const created: ProposalStore = { records: new Map<string, ProposalRecord>(), seq: 0 }
  stores.set(state, created)
  return created
}

/** 生成稳定、可读的提案 id：<kind>-<序号>。 */
function nextProposalId(store: ProposalStore, kind: ProposalKind): string {
  store.seq += 1
  return 'proposal-' + kind + '-' + String(store.seq)
}

/** expectedRevision 校验：只在显式传入时生效。 */
function revisionError(state: EditorToolState, expectedRevision?: number): string | null {
  if (expectedRevision === undefined) return null
  if (!state.session) return 'NO_DOCUMENT: 请先调用 editor_open_document'
  if (state.session.revision !== expectedRevision) {
    return (
      'STALE_REVISION: expected ' + expectedRevision + ', actual ' + state.session.revision
    )
  }
  return null
}

/** provider 结果兜底校验：结构非法按 PROVIDER_FAILED 处理，避免把脏数据写进登记表。 */
function isUsableProposal(value: unknown): value is CutoutResult | MaskRefineResult {
  if (!value || typeof value !== 'object') return false
  const candidate = value as { proposalId?: unknown; summary?: unknown }
  return typeof candidate.proposalId === 'string' && typeof candidate.summary === 'string'
}

async function runCutout(
  provider: EditorImageProvider,
  input: CutoutInput,
): Promise<CutoutResult> {
  return provider.cutout(input)
}

async function runMaskRefine(
  provider: EditorImageProvider,
  input: MaskRefineInput,
): Promise<MaskRefineResult> {
  return provider.maskRefine(input)
}

export function registerProposalTools(server: McpServer, state: EditorToolState): void {
  server.registerTool(
    'editor_propose_cutout',
    {
      title: '抠图提案',
      description:
        '请求图像 provider 生成抠图提案。只返回 proposalId / 预览引用 / 摘要，不修改文档。未注入 provider 时返回 PROVIDER_UNAVAILABLE。',
      inputSchema: {
        targetLayerId: z.string().optional().describe('主体图层 id；不填由 provider 判定'),
        instruction: z.string().optional().describe('自然语言提示词'),
        expectedRevision: z.number().int().optional().describe('传入则校验 revision'),
      },
    },
    async (args) => {
      const provider = state.provider
      if (!provider) return fail(PROVIDER_UNAVAILABLE + ': 未注入图像 provider')
      const stale = revisionError(state, args.expectedRevision)
      if (stale) return fail(stale)
      if (!state.session) return fail('NO_DOCUMENT: 请先调用 editor_open_document')

      const session = state.session
      const doc = session.document
      const input: CutoutInput = {
        documentId: doc.id,
        documentRevision: session.revision,
        canvas: { width: doc.canvas.width, height: doc.canvas.height },
        layerIds: Object.keys(doc.layers),
        targetLayerId: args.targetLayerId,
        instruction: args.instruction,
      }
      try {
        const result = await runCutout(provider, input)
        if (!isUsableProposal(result)) {
          return fail(PROVIDER_FAILED + ': provider 返回的提案结构非法')
        }
        const store = storeFor(state)
        const proposalId = result.proposalId || nextProposalId(store, 'cutout')
        const record: ProposalRecord = {
          proposalId,
          kind: 'cutout',
          summary: result.summary,
          previewAssetRef: result.previewAssetRef,
          revision: session.revision,
          status: 'pending',
          createdAt: Date.now(),
        }
        store.records.set(proposalId, record)
        return json({ ...record, applied: false })
      } catch (error) {
        return fail(PROVIDER_FAILED + ': ' + (error as Error).message)
      }
    },
  )

  server.registerTool(
    'editor_propose_mask_refine',
    {
      title: '蒙版细化提案',
      description:
        '请求图像 provider 生成蒙版细化提案。只返回 proposalId / 预览引用 / 摘要，不修改文档。未注入 provider 时返回 PROVIDER_UNAVAILABLE。',
      inputSchema: {
        layerId: z.string().describe('蒙版所属图层 id'),
        maskRef: z.string().optional().describe('现有蒙版引用；不填表示重新生成'),
        instruction: z.string().optional().describe('自然语言提示词'),
        expectedRevision: z.number().int().optional().describe('传入则校验 revision'),
      },
    },
    async (args) => {
      const provider = state.provider
      if (!provider) return fail(PROVIDER_UNAVAILABLE + ': 未注入图像 provider')
      const stale = revisionError(state, args.expectedRevision)
      if (stale) return fail(stale)
      if (!state.session) return fail('NO_DOCUMENT: 请先调用 editor_open_document')

      const session = state.session
      const doc = session.document
      const input: MaskRefineInput = {
        documentId: doc.id,
        documentRevision: session.revision,
        canvas: { width: doc.canvas.width, height: doc.canvas.height },
        layerId: args.layerId,
        maskRef: args.maskRef,
        instruction: args.instruction,
      }
      try {
        const result = await runMaskRefine(provider, input)
        if (!isUsableProposal(result)) {
          return fail(PROVIDER_FAILED + ': provider 返回的提案结构非法')
        }
        const store = storeFor(state)
        const proposalId = result.proposalId || nextProposalId(store, 'mask_refine')
        const record: ProposalRecord = {
          proposalId,
          kind: 'mask_refine',
          summary: result.summary,
          previewAssetRef: result.previewAssetRef,
          revision: session.revision,
          status: 'pending',
          createdAt: Date.now(),
        }
        store.records.set(proposalId, record)
        return json({ ...record, applied: false })
      } catch (error) {
        return fail(PROVIDER_FAILED + ': ' + (error as Error).message)
      }
    },
  )

  server.registerTool(
    'editor_get_job',
    {
      title: '查询提案任务',
      description:
        '按 proposalId 查询提案状态。不存在时返回 JOB_NOT_FOUND。未注入 provider 时同样按登记表判定。',
      inputSchema: {
        jobId: z.string().describe('提案 / 任务 id'),
        expectedRevision: z.number().int().optional().describe('传入则校验 revision'),
      },
    },
    async (args) => {
      const stale = revisionError(state, args.expectedRevision)
      if (stale) return fail(stale)
      const record = storeFor(state).records.get(args.jobId)
      if (!record) return fail(JOB_NOT_FOUND + ': ' + args.jobId)
      return json(record)
    },
  )

  server.registerTool(
    'editor_reject_patch',
    {
      title: '拒绝提案',
      description:
        '拒绝一个提案并将其状态置为 rejected。不修改文档。提案不存在时返回 JOB_NOT_FOUND。',
      inputSchema: {
        proposalId: z.string().describe('要拒绝的提案 id'),
        reason: z.string().optional().describe('拒绝原因，仅用于回显'),
        expectedRevision: z.number().int().optional().describe('传入则校验 revision'),
      },
    },
    async (args) => {
      const stale = revisionError(state, args.expectedRevision)
      if (stale) return fail(stale)
      const record = storeFor(state).records.get(args.proposalId)
      if (!record) return fail(JOB_NOT_FOUND + ': ' + args.proposalId)
      record.status = 'rejected'
      return json({ ...record, reason: args.reason })
    },
  )
}
