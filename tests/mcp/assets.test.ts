// @vitest-environment node
/**
 * M6 验收：图片导入与资产导出。
 *
 * 用真实 PNG fixture 走一遍：导入 → 尺寸正确 → 导出后字节可往返。
 */

import { mkdtempSync, readFileSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'

import { createEditorMcpServer, type EditorMcpServerOptions } from '../../src/mcp/server.js'

const FIXTURE = join(process.cwd(), 'tests/fixtures/png/alpha-padding.png')

async function connect(options: EditorMcpServerOptions = {}): Promise<Client> {
  const { server } = createEditorMcpServer(options)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'asset-client', version: '1.0.0' })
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

function makeWorkspaceWithFixture(): string {
  const workspace = mkdtempSync(join(tmpdir(), 'ws-assets-'))
  copyFileSync(FIXTURE, join(workspace, 'photo.png'))
  return workspace
}

describe('editor_import_image', () => {
  it('imports a PNG from the workspace and reports its size', async () => {
    const workspace = makeWorkspaceWithFixture()
    const client = await connect({ workspace, mode: 'direct' })
    await call(client, 'editor_open_document', { width: 64, height: 64 })

    const imported = await call(client, 'editor_import_image', { path: 'photo.png', x: 5, y: 6 })
    expect(imported.isError).toBe(false)
    expect(imported.data.width).toBe(16)
    expect(imported.data.height).toBe(16)
    expect(imported.data.revision).toBe(1)

    const layers = await call(client, 'editor_list_layers')
    expect(layers.data.layers[0]).toMatchObject({ type: 'image', x: 5, y: 6, width: 16, height: 16 })
  })

  it('rejects a path outside the workspace', async () => {
    const client = await connect({ workspace: makeWorkspaceWithFixture(), mode: 'direct' })
    await call(client, 'editor_open_document', {})
    const result = await call(client, 'editor_import_image', { path: '../outside.png' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('PATH_ESCAPE')
  })

  it('requires a workspace for path imports', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', {})
    const result = await call(client, 'editor_import_image', { path: 'photo.png' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('WORKSPACE_REQUIRED')
  })

  it('rejects non-PNG payloads', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', {})
    const result = await call(client, 'editor_import_image', {
      dataUrl: 'data:image/jpeg;base64,AAAA',
    })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('UNSUPPORTED_IMAGE')
  })

  it('requires an image source', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', {})
    const result = await call(client, 'editor_import_image', {})
    expect(result.isError).toBe(true)
    expect(result.text).toContain('IMAGE_SOURCE_REQUIRED')
  })
})

describe('editor_export_asset', () => {
  it('round-trips the imported bytes', async () => {
    const workspace = makeWorkspaceWithFixture()
    const client = await connect({ workspace, mode: 'direct' })
    await call(client, 'editor_open_document', {})

    const imported = await call(client, 'editor_import_image', { path: 'photo.png' })
    const exported = await call(client, 'editor_export_asset', { assetId: imported.data.assetId })

    expect(exported.isError).toBe(false)
    expect(exported.data.mimeType).toBe('image/png')
    const original = readFileSync(join(workspace, 'photo.png'))
    const roundTripped = Buffer.from(exported.data.bytesBase64, 'base64')
    expect(roundTripped.equals(original)).toBe(true)
  })

  it('reports a missing asset', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', {})
    const result = await call(client, 'editor_export_asset', { assetId: 'nope' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('ASSET_NOT_FOUND')
  })
})
