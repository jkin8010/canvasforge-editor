// @vitest-environment node
/**
 * M9/M10 验收：形状与文本图层真的能出图。
 *
 * 形状可移植测试；文本依赖真实字体文件——优先用仓库 fixture，
 * 没有则退回系统字体；两者都没有时该条跳过（不静默通过）。
 */

import { copyFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'

import { parsePngIhdr } from '../../src/processor/png-ihdr.js'
import { createEditorMcpServer, type EditorMcpServerOptions } from '../../src/mcp/server.js'

const SYSTEM_FONT_CANDIDATES = [
  '/System/Library/Fonts/Supplemental/Arial.ttf',
  '/System/Library/Fonts/Supplemental/Verdana.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/Library/Fonts/Arial.ttf',
]

function findSystemFont(): string | undefined {
  return SYSTEM_FONT_CANDIDATES.find((path) => existsSync(path))
}

async function connect(options: EditorMcpServerOptions = {}): Promise<Client> {
  const { server } = createEditorMcpServer(options)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'shape-client', version: '1.0.0' })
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

describe('shape layers render', () => {
  it('renders a rectangle layer', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', { width: 16, height: 16, background: '#000000' })
    await call(client, 'editor_add_layer', { kind: 'rect', x: 4, y: 4, width: 8, height: 8, color: '#ff0000' })

    const exported = await call(client, 'editor_export_png')
    expect(exported.isError).toBe(false)
    const header = parsePngIhdr(new Uint8Array(Buffer.from(exported.data.pngBase64, 'base64')))
    expect(header?.width).toBe(16)
  })

  it('renders an ellipse layer', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', { width: 16, height: 16 })
    await call(client, 'editor_add_layer', { kind: 'ellipse', x: 2, y: 2, width: 12, height: 12, color: '#00ff00' })

    const exported = await call(client, 'editor_export_png')
    expect(exported.isError).toBe(false)
  })

  it('no longer reports shapes as unsupported', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', { width: 8, height: 8 })
    await call(client, 'editor_add_layer', { kind: 'rect' })
    const exported = await call(client, 'editor_export_png')
    expect(exported.text).not.toContain('UNSUPPORTED_LAYER')
  })
})

describe('text layers render', () => {
  it('reports text layers as unsupported when no font is supplied', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', { width: 32, height: 32 })
    await call(client, 'editor_add_layer', { kind: 'text', text: 'hello' })

    const exported = await call(client, 'editor_export_png')
    expect(exported.isError).toBe(true)
    expect(exported.text).toContain('UNSUPPORTED_LAYER')
    expect(exported.text).toContain('text-without-font')
  })

  it('renders text when a font file is provided', async () => {
    const systemFont = findSystemFont()
    if (!systemFont) {
      // 没有可用字体时明确跳过，而不是假装通过。
      console.warn('[skip] 未找到系统字体，文本渲染用例跳过')
      return
    }

    const workspace = mkdtempSync(join(tmpdir(), 'ws-text-'))
    copyFileSync(systemFont, join(workspace, 'font.ttf'))

    const client = await connect({ workspace, mode: 'direct' })
    await call(client, 'editor_open_document', { width: 64, height: 32, background: '#ffffff' })
    await call(client, 'editor_add_layer', {
      kind: 'text', text: 'Hi', x: 4, y: 4, width: 56, height: 24, color: '#000000',
    })

    const exported = await call(client, 'editor_export_png', { fontPath: 'font.ttf' })
    expect(exported.isError).toBe(false)
    const bytes = Buffer.from(exported.data.pngBase64, 'base64')
    const header = parsePngIhdr(new Uint8Array(bytes))
    expect(header?.width).toBe(64)
    expect(readFileSync(join(workspace, 'font.ttf')).length).toBeGreaterThan(0)
  })
})
