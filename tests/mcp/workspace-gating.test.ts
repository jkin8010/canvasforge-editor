// @vitest-environment node
/**
 * M3 验收：模式门禁与工作区路径约束。
 *
 * - proposal（默认）不允许写文件；
 * - direct 才允许 save 到工作区；
 * - 一切文件路径必须先过 workspace 守卫，越界与符号链接逃逸都要拒。
 */

import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'

import { createEditorMcpServer, type EditorMcpServerOptions } from '../../src/mcp/server.js'

async function connect(options: EditorMcpServerOptions = {}): Promise<Client> {
  const { server } = createEditorMcpServer(options)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'gate-client', version: '1.0.0' })
  await client.connect(clientTransport)
  return client
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ isError: boolean; data: any; text: string }> {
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

function makeWorkspace() {
  return mkdtempSync(join(tmpdir(), 'ws-mcp-'))
}

describe('workspace and mode gating', () => {
  it('rejects path-based open without workspace', async () => {
    const client = await connect()
    const result = await call(client, 'editor_open_document', { path: 'a.json' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('WORKSPACE_REQUIRED')
  })

  it('rejects save to path in proposal mode', async () => {
    const workspace = makeWorkspace()
    const client = await connect({ workspace, mode: 'proposal' })
    await call(client, 'editor_open_document', { width: 32, height: 32 })

    const result = await call(client, 'editor_save', { path: 'out.json' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('MODE_DENIED')
  })

  it('writes and reopens a project in direct mode', async () => {
    const workspace = makeWorkspace()
    const client = await connect({ workspace, mode: 'direct' })
    await call(client, 'editor_open_document', { width: 40, height: 30 })
    await call(client, 'editor_add_layer', { kind: 'rect' })

    const saved = await call(client, 'editor_save', { path: 'project.json' })
    expect(saved.isError).toBe(false)
    expect(saved.data.saved.bytes).toBeGreaterThan(0)
    expect(readFileSync(join(workspace, 'project.json'), 'utf8').length).toBeGreaterThan(0)

    const reopened = await call(client, 'editor_open_document', { path: 'project.json' })
    expect(reopened.isError).toBe(false)
    const listed = await call(client, 'editor_list_layers')
    expect(listed.data.layers).toHaveLength(1)
  })

  it('rejects parent traversal on open', async () => {
    const workspace = makeWorkspace()
    const client = await connect({ workspace, mode: 'direct' })
    const result = await call(client, 'editor_open_document', { path: '../outside.json' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('PATH_ESCAPE')
  })

  it('rejects absolute path outside workspace on save', async () => {
    const workspace = makeWorkspace()
    const client = await connect({ workspace, mode: 'direct' })
    await call(client, 'editor_open_document', {})
    const result = await call(client, 'editor_save', { path: '/tmp/definitely-outside.json' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('PATH_ESCAPE')
  })
})
