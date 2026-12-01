// @vitest-environment node
/**
 * M3 验收：provider 契约与提案类工具。
 *
 * 覆盖：
 * 1. 未注入 provider 时四个工具的确定行为（PROVIDER_UNAVAILABLE / JOB_NOT_FOUND），且不抛协议异常；
 * 2. 注入 mock provider 后 propose_cutout 得到 proposalId，editor_get_job 可查、editor_reject_patch 可拒；
 * 3. expectedRevision 与 session revision 不一致时返回 STALE_REVISION；
 * 4. provider 抛错时归一为 PROVIDER_FAILED。
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'

import { createEditorMcpServer } from '../../src/mcp/server.js'
import type {
  CutoutInput,
  EditorImageProvider,
  MaskRefineInput,
} from '../../src/mcp/providers.js'

interface ToolResult {
  isError?: boolean
  content: Array<{ text?: string }>
}

async function connectClient(provider?: EditorImageProvider): Promise<Client> {
  const { server } = createEditorMcpServer({
    name: 'editor-test',
    version: '0.0.0',
    provider,
  })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'test-client', version: '1.0.0' })
  await client.connect(clientTransport)
  return client
}

function parse(result: unknown): any {
  const content = (result as { content?: Array<{ text?: string }> }).content ?? []
  return JSON.parse(content[0]?.text ?? '{}')
}

function errorText(result: unknown): string {
  const content = (result as { content?: Array<{ text?: string }> }).content ?? []
  return content[0]?.text ?? ''
}

function createMockProvider(): EditorImageProvider {
  return {
    async cutout(_input: CutoutInput) {
      return {
        proposalId: 'proposal-cutout-1',
        previewAssetRef: 'asset://preview/cutout-1',
        summary: '已生成抠图提案',
      }
    },
    async maskRefine(_input: MaskRefineInput) {
      return { proposalId: 'proposal-mask-1', summary: '已生成蒙版细化提案' }
    },
  }
}

describe('editor MCP proposals without provider', () => {
  it('returns PROVIDER_UNAVAILABLE from editor_propose_cutout', async () => {
    const client = await connectClient()
    await client.callTool({ name: 'editor_open_document', arguments: {} })

    const result = (await client.callTool({
      name: 'editor_propose_cutout',
      arguments: { instruction: '去掉背景' },
    })) as ToolResult

    expect(result.isError).toBe(true)
    expect(errorText(result)).toContain('PROVIDER_UNAVAILABLE')
  })

  it('returns PROVIDER_UNAVAILABLE from editor_propose_mask_refine', async () => {
    const client = await connectClient()
    await client.callTool({ name: 'editor_open_document', arguments: {} })

    const result = (await client.callTool({
      name: 'editor_propose_mask_refine',
      arguments: { layerId: 'layer-x' },
    })) as ToolResult

    expect(result.isError).toBe(true)
    expect(errorText(result)).toContain('PROVIDER_UNAVAILABLE')
  })

  it('returns JOB_NOT_FOUND from editor_get_job for an unknown id', async () => {
    const client = await connectClient()
    await client.callTool({ name: 'editor_open_document', arguments: {} })

    const result = (await client.callTool({
      name: 'editor_get_job',
      arguments: { jobId: 'proposal-cutout-404' },
    })) as ToolResult

    expect(result.isError).toBe(true)
    expect(errorText(result)).toContain('JOB_NOT_FOUND')
  })

  it('returns JOB_NOT_FOUND from editor_reject_patch for an unknown id', async () => {
    const client = await connectClient()

    const result = (await client.callTool({
      name: 'editor_reject_patch',
      arguments: { proposalId: 'proposal-cutout-404' },
    })) as ToolResult

    expect(result.isError).toBe(true)
    expect(errorText(result)).toContain('JOB_NOT_FOUND')
  })
})

describe('editor MCP proposals with provider', () => {
  it('creates a cutout proposal and exposes it through editor_get_job', async () => {
    const client = await connectClient(createMockProvider())
    await client.callTool({ name: 'editor_open_document', arguments: {} })

    const proposal = parse(
      await client.callTool({ name: 'editor_propose_cutout', arguments: { instruction: '抠人物' } }),
    )
    expect(proposal.proposalId).toBe('proposal-cutout-1')
    expect(proposal.previewAssetRef).toBe('asset://preview/cutout-1')
    expect(proposal.summary).toBe('已生成抠图提案')
    expect(proposal.status).toBe('pending')
    expect(proposal.applied).toBe(false)

    const job = parse(
      await client.callTool({
        name: 'editor_get_job',
        arguments: { jobId: proposal.proposalId },
      }),
    )
    expect(job).toMatchObject({ kind: 'cutout', status: 'pending', revision: 0 })
  })

  it('creates a mask refine proposal', async () => {
    const client = await connectClient(createMockProvider())
    await client.callTool({ name: 'editor_open_document', arguments: {} })

    const proposal = parse(
      await client.callTool({
        name: 'editor_propose_mask_refine',
        arguments: { layerId: 'layer-1', maskRef: 'asset://mask/1' },
      }),
    )
    expect(proposal.proposalId).toBe('proposal-mask-1')
    expect(proposal.kind).toBe('mask_refine')
  })

  it('rejects a proposal without touching the document', async () => {
    const client = await connectClient(createMockProvider())
    await client.callTool({ name: 'editor_open_document', arguments: {} })
    const proposal = parse(
      await client.callTool({ name: 'editor_propose_cutout', arguments: {} }),
    )

    const rejected = parse(
      await client.callTool({
        name: 'editor_reject_patch',
        arguments: { proposalId: proposal.proposalId, reason: '边缘不满意' },
      }),
    )
    expect(rejected.status).toBe('rejected')
    expect(rejected.reason).toBe('边缘不满意')

    const job = parse(
      await client.callTool({
        name: 'editor_get_job',
        arguments: { jobId: proposal.proposalId },
      }),
    )
    expect(job.status).toBe('rejected')

    const context = parse(await client.callTool({ name: 'editor_get_context', arguments: {} }))
    expect(context.revision).toBe(0)
  })

  it('rejects a stale expectedRevision on proposal tools', async () => {
    const client = await connectClient(createMockProvider())
    await client.callTool({ name: 'editor_open_document', arguments: {} })
    await client.callTool({ name: 'editor_add_layer', arguments: { kind: 'rect' } })

    const propose = (await client.callTool({
      name: 'editor_propose_cutout',
      arguments: { expectedRevision: 0 },
    })) as ToolResult
    expect(propose.isError).toBe(true)
    expect(errorText(propose)).toContain('STALE_REVISION')

    const job = (await client.callTool({
      name: 'editor_get_job',
      arguments: { jobId: 'proposal-cutout-1', expectedRevision: 0 },
    })) as ToolResult
    expect(job.isError).toBe(true)
    expect(errorText(job)).toContain('STALE_REVISION')
  })

  it('accepts a matching expectedRevision', async () => {
    const client = await connectClient(createMockProvider())
    await client.callTool({ name: 'editor_open_document', arguments: {} })

    const proposal = parse(
      await client.callTool({
        name: 'editor_propose_cutout',
        arguments: { expectedRevision: 0 },
      }),
    )
    expect(proposal.proposalId).toBe('proposal-cutout-1')
  })

  it('maps provider failures to PROVIDER_FAILED', async () => {
    const broken: EditorImageProvider = {
      async cutout() {
        throw new Error('model timeout')
      },
      async maskRefine() {
        throw new Error('model timeout')
      },
    }
    const client = await connectClient(broken)
    await client.callTool({ name: 'editor_open_document', arguments: {} })

    const result = (await client.callTool({
      name: 'editor_propose_cutout',
      arguments: {},
    })) as ToolResult

    expect(result.isError).toBe(true)
    expect(errorText(result)).toContain('PROVIDER_FAILED')
    expect(errorText(result)).toContain('model timeout')
  })
})
