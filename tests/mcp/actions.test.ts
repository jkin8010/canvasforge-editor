// @vitest-environment node
/**
 * MCP 动作工具：让 AI 用「意图」而不是「裸数值」改文档。
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'

import { createEditorMcpServer } from '../../src/mcp/server.js'

async function connect(): Promise<Client> {
  const { server } = createEditorMcpServer({ name: 'actions', version: '0.0.0' })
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
  try {
    data = JSON.parse(text)
  } catch {
    data = null
  }
  return { isError: !!result.isError, data, text }
}

describe('MCP design actions', () => {
  it('lists align candidates for the current document', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', { width: 100, height: 100 })
    await call(client, 'editor_add_layer', { kind: 'rect', width: 20, height: 10 })

    const listed = await call(client, 'editor_list_actions')
    expect(listed.isError).toBe(false)
    const labels = listed.data.actions
      .filter((action: any) => action.kind === 'align-to-canvas')
      .map((action: any) => action.label)
    expect(labels).toEqual(['左对齐', '水平居中', '右对齐', '顶对齐', '垂直居中', '底对齐'])
  })

  it('applies an action as one undoable transaction', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', { width: 100, height: 100 })
    const added = await call(client, 'editor_add_layer', { kind: 'rect', width: 20, height: 10, x: 37, y: 42 })

    const applied = await call(client, 'editor_apply_action', {
      kind: 'align-to-canvas',
      label: '左对齐',
      layerIds: [added.data.layerId],
    })
    expect(applied.isError).toBe(false)
    expect(applied.data.applied).toBe(1)
    expect(applied.data.revision).toBe(added.data.revision + 1)

    const listed = await call(client, 'editor_list_layers')
    expect(listed.data.layers[0].x).toBe(0)
  })

  it('refuses unknown candidates and shows what is available', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', { width: 50, height: 50 })
    await call(client, 'editor_add_layer', { kind: 'rect' })

    const result = await call(client, 'editor_apply_action', { kind: 'align-to-canvas', label: '斜着对齐' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('ACTION_NOT_FOUND')
    expect(result.text).toContain('align-to-canvas/左对齐')
  })

  it('returns changed=false when an action is already satisfied', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', { width: 100, height: 100 })
    const added = await call(client, 'editor_add_layer', { kind: 'rect', width: 20, height: 10, x: 0 })

    // 已经在左边，再左对齐不产生补丁
    const applied = await call(client, 'editor_apply_action', {
      kind: 'align-to-canvas', label: '左对齐', layerIds: [added.data.layerId],
    })
    expect(applied.isError).toBe(false)
    expect(applied.data.changed).toBe(false)
    expect(applied.data.applied).toBe(0)
  })

  it('rejects a stale expectedRevision', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', { width: 100, height: 100 })
    const added = await call(client, 'editor_add_layer', { kind: 'rect', width: 20, height: 10, x: 30 })

    const result = await call(client, 'editor_apply_action', {
      kind: 'align-to-canvas', label: '左对齐', layerIds: [added.data.layerId], expectedRevision: 0,
    })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('STALE_REVISION')
  })
})
