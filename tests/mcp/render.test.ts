// @vitest-environment node
/**
 * M7 验收：MCP 真的出图。
 *
 * 从零走一遍：开文档 → 导入真实 PNG fixture → 导出 PNG → 校验产物是合法 PNG 且尺寸正确。
 * wasm 在 Node 里真实加载，不是打桩。
 */

import { mkdtempSync, readFileSync, copyFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'

import { parsePngIhdr } from '../../src/processor/png-ihdr.js'
import { createEditorMcpServer, type EditorMcpServerOptions } from '../../src/mcp/server.js'

const FIXTURE = join(process.cwd(), 'tests/fixtures/png/alpha-padding.png')

async function connect(options: EditorMcpServerOptions = {}): Promise<Client> {
  const { server } = createEditorMcpServer(options)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'render-client', version: '1.0.0' })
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

function makeWorkspace(): string {
  const workspace = mkdtempSync(join(tmpdir(), 'ws-render-'))
  copyFileSync(FIXTURE, join(workspace, 'photo.png'))
  return workspace
}

describe('editor_export_png', () => {
  it('renders a canvas with an imported image layer', async () => {
    const workspace = makeWorkspace()
    const client = await connect({ workspace, mode: 'direct' })
    await call(client, 'editor_open_document', { width: 32, height: 32, background: '#ff0000' })
    await call(client, 'editor_import_image', { path: 'photo.png', x: 8, y: 8 })

    const exported = await call(client, 'editor_export_png')
    expect(exported.isError).toBe(false)
    expect(exported.data.width).toBe(32)
    expect(exported.data.height).toBe(32)

    const bytes = Buffer.from(exported.data.pngBase64, 'base64')
    const header = parsePngIhdr(new Uint8Array(bytes))
    expect(header).toBeDefined()
    expect(header?.width).toBe(32)
    expect(header?.height).toBe(32)
    expect(header?.bitDepth).toBe(8)
  })

  it('writes the PNG into the workspace in direct mode', async () => {
    const workspace = makeWorkspace()
    const client = await connect({ workspace, mode: 'direct' })
    await call(client, 'editor_open_document', { width: 24, height: 16, background: '#00ff00' })
    await call(client, 'editor_import_image', { path: 'photo.png' })

    const exported = await call(client, 'editor_export_png', { path: 'out.png' })
    expect(exported.isError).toBe(false)
    expect(exported.data.saved.bytes).toBeGreaterThan(0)

    const target = join(workspace, 'out.png')
    expect(existsSync(target)).toBe(true)
    const header = parsePngIhdr(new Uint8Array(readFileSync(target)))
    expect(header?.width).toBe(24)
    expect(header?.height).toBe(16)
  })

  it('refuses to write without direct mode', async () => {
    const workspace = makeWorkspace()
    const client = await connect({ workspace, mode: 'proposal' })
    await call(client, 'editor_open_document', { width: 8, height: 8 })
    await call(client, 'editor_import_image', { path: 'photo.png' })

    const result = await call(client, 'editor_export_png', { path: 'out.png' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('MODE_DENIED')
  })

  it('reports unsupported layers instead of silently dropping them', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', { width: 16, height: 16 })
    // 形状层自 M9 起已支持；文本层在没给字体时仍必须明确报错，
    // 不能静默跳过——"少画了东西但返回成功"比报错更难排查。
    await call(client, 'editor_add_layer', { kind: 'text', text: 'hi' })

    const result = await call(client, 'editor_export_png')
    expect(result.isError).toBe(true)
    expect(result.text).toContain('UNSUPPORTED_LAYER')
    expect(result.text).toContain('text-without-font')
  })

  it('renders an empty canvas when there are no layers', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', { width: 8, height: 8, background: '#0000ff' })

    const exported = await call(client, 'editor_export_png')
    expect(exported.isError).toBe(false)
    const header = parsePngIhdr(new Uint8Array(Buffer.from(exported.data.pngBase64, 'base64')))
    expect(header?.width).toBe(8)
  })

  it('requires an open document', async () => {
    const client = await connect()
    const result = await call(client, 'editor_export_png')
    expect(result.isError).toBe(true)
    expect(result.text).toContain('NO_DOCUMENT')
  })
})
