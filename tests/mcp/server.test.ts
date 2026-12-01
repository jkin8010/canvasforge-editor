// @vitest-environment node
/**
 * M2 验收：通过内存传输走一遍真实 MCP 协议（listTools → callTool），
 * 验证工具注册、参数校验与 headless 会话的串联。
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'

import { createEditorMcpServer } from '../../src/mcp/server.js'

async function connectClient(): Promise<Client> {
  const { server } = createEditorMcpServer({ name: 'editor-test', version: '0.0.0' })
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

describe('editor MCP server', () => {
  it('lists the registered tools', async () => {
    const client = await connectClient()
    const { tools } = await client.listTools()
    const names = tools.map((tool) => tool.name).sort()

    expect(names).toEqual([
      'editor_add_layer',
      'editor_apply_action',
      'editor_export_asset',
      'editor_export_gif',
      'editor_export_png',
      'editor_get_context',
      'editor_get_job',
      'editor_import_image',
      'editor_list_actions',
      'editor_list_layers',
      'editor_open_document',
      'editor_propose_cutout',
      'editor_propose_mask_refine',
      'editor_reject_patch',
      'editor_save',
      'editor_update_layer',
    ])
  })

  it('opens a document and reports canvas size', async () => {
    const client = await connectClient()
    await client.callTool({ name: 'editor_open_document', arguments: { width: 64, height: 48 } })

    const context = parse(
      await client.callTool({ name: 'editor_get_context', arguments: {} }),
    )
    expect(context.canvas).toEqual({ width: 64, height: 48 })
    expect(context.revision).toBe(0)
  })

  it('adds a layer and lists it', async () => {
    const client = await connectClient()
    await client.callTool({ name: 'editor_open_document', arguments: { width: 100, height: 100 } })

    const added = parse(
      await client.callTool({
        name: 'editor_add_layer',
        arguments: { kind: 'rect', x: 5, y: 6, width: 20, height: 10, color: '#ff0000' },
      }),
    )
    expect(added.revision).toBe(1)

    const listed = parse(await client.callTool({ name: 'editor_list_layers', arguments: {} }))
    expect(listed.layers).toHaveLength(1)
    expect(listed.layers[0]).toMatchObject({ type: 'shape', x: 5, y: 6, width: 20, height: 10 })
  })

  it('updates a layer', async () => {
    const client = await connectClient()
    await client.callTool({ name: 'editor_open_document', arguments: {} })
    const added = parse(
      await client.callTool({ name: 'editor_add_layer', arguments: { kind: 'ellipse' } }),
    )

    const updated = parse(
      await client.callTool({
        name: 'editor_update_layer',
        arguments: { layerId: added.layerId, visible: false, opacity: 0.5 },
      }),
    )
    expect(updated.changed).toBe(true)

    const listed = parse(await client.callTool({ name: 'editor_list_layers', arguments: {} }))
    expect(listed.layers[0]).toMatchObject({ visible: false, opacity: 0.5 })
  })

  it('saves a manifest that can be reopened', async () => {
    const client = await connectClient()
    await client.callTool({ name: 'editor_open_document', arguments: { width: 64, height: 48 } })
    await client.callTool({ name: 'editor_add_layer', arguments: { kind: 'rect' } })

    const saved = parse(await client.callTool({ name: 'editor_save', arguments: {} }))
    expect(typeof saved.manifest).toBe('string')

    await client.callTool({
      name: 'editor_open_document',
      arguments: { manifest: saved.manifest },
    })
    const listed = parse(await client.callTool({ name: 'editor_list_layers', arguments: {} }))
    expect(listed.layers).toHaveLength(1)
  })

  it('returns an error when no document is open', async () => {
    const client = await connectClient()
    const result = (await client.callTool({ name: 'editor_get_context', arguments: {} })) as {
      isError?: boolean
      content: Array<{ text?: string }>
    }
    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toContain('NO_DOCUMENT')
  })

  it('rejects a stale expectedRevision', async () => {
    const client = await connectClient()
    await client.callTool({ name: 'editor_open_document', arguments: {} })
    await client.callTool({ name: 'editor_add_layer', arguments: { kind: 'rect' } })

    const result = (await client.callTool({
      name: 'editor_add_layer',
      arguments: { kind: 'ellipse', expectedRevision: 0 },
    })) as { isError?: boolean; content: Array<{ text?: string }> }

    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toContain('STALE_REVISION')
  })
})
