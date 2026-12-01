// @vitest-environment node
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'

import { createEditorMcpServer } from '../../src/mcp/server.js'

async function connect(): Promise<Client> {
  const { server } = createEditorMcpServer({ name: 'ref', version: '0.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(clientTransport)
  return client
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as {
    isError?: boolean
    content: Array<{ text?: string }>
  }
  const text = result.content[0]?.text ?? ''
  let data: any = null
  try { data = JSON.parse(text) } catch { data = null }
  return { isError: !!result.isError, data, text }
}

describe('MCP align-to-reference', () => {
  it('lists reference actions only when referenceLayerId is given', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', { width: 200, height: 200 })
    const a = await call(client, 'editor_add_layer', { kind: 'rect', width: 20, height: 10, x: 0, y: 0 })
    const b = await call(client, 'editor_add_layer', { kind: 'rect', width: 20, height: 10, x: 100, y: 100 })

    const without = await call(client, 'editor_list_actions', { layerIds: [a.data.layerId, b.data.layerId] })
    expect(without.data.actions.some((x: any) => x.kind === 'align-to-reference')).toBe(false)

    const withRef = await call(client, 'editor_list_actions', {
      layerIds: [a.data.layerId, b.data.layerId],
      referenceLayerId: a.data.layerId,
    })
    const labels = withRef.data.actions.filter((x: any) => x.kind === 'align-to-reference').map((x: any) => x.label)
    expect(labels).toContain('左对齐')
  })

  it('applies the alignment relative to the reference', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', { width: 300, height: 300 })
    const ref = await call(client, 'editor_add_layer', { kind: 'rect', width: 40, height: 20, x: 120, y: 60 })
    const target = await call(client, 'editor_add_layer', { kind: 'rect', width: 20, height: 10, x: 0, y: 0 })

    const applied = await call(client, 'editor_apply_action', {
      kind: 'align-to-reference',
      label: '左对齐',
      layerIds: [ref.data.layerId, target.data.layerId],
      referenceLayerId: ref.data.layerId,
    })
    expect(applied.isError).toBe(false)
    expect(applied.data.applied).toBe(1)

    const listed = await call(client, 'editor_list_layers')
    const moved = listed.data.layers.find((x: any) => x.id === target.data.layerId)
    expect(moved.x).toBe(120)
  })
})
