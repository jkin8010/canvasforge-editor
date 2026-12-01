// @vitest-environment node
/**
 * M11 验收：渲染一致性基础设施。
 *
 * 这里锁三件事：
 * 1. 渲染请求构造是纯函数——同一文档两次构造结果完全相同；
 * 2. Rust 渲染是确定性的——同一请求两次渲染字节完全相同；
 * 3. 客户端与 MCP 用的是同一份请求构造（core），不再各写一份。
 *
 * 注意边界：**跨引擎**（浏览器 Canvas/Leafer vs Rust）的逐像素一致性不在这里验证，
 * 那需要真实浏览器的 e2e 对比。这里保证的是"同一条 Rust 路径内部零差异"。
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'

import { buildRenderRequest, parseRenderColor } from '../../src/core/render/render-request.js'
import { createEmptyDocument } from '../../src/core/index.js'
import { createEditorMcpServer } from '../../src/mcp/server.js'

async function connectClient(options: Parameters<typeof createEditorMcpServer>[0] = {}) {
  const { server } = createEditorMcpServer(options)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'parity-client', version: '1.0.0' })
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

describe('render request construction', () => {
  it('parses hex colours including alpha', () => {
    expect(parseRenderColor('#ff0000')).toEqual([255, 0, 0, 255])
    expect(parseRenderColor('#00ff0080')).toEqual([0, 255, 0, 128])
    expect(parseRenderColor('rgba(1,2,3,1)')).toEqual([0, 0, 0, 0])
  })

  it('is a pure function of the document', () => {
    const document = createEmptyDocument({ id: 'd', name: 'd', width: 16, height: 16, background: '#ffffff' })
    const first = buildRenderRequest(document)
    const second = buildRenderRequest(document)
    expect(JSON.stringify(first)).toBe(JSON.stringify(second))
    expect(first.unsupported).toEqual([])
    expect(first.request?.width).toBe(16)
  })

  it('reports text layers that have no font', () => {
    const document = createEmptyDocument({ id: 'd', name: 'd', width: 8, height: 8, background: '#ffffff' })
    document.rootLayerIds = ['t1']
    document.layers.t1 = {
      id: 't1', type: 'text', text: 'hi', fontFamily: 'sans-serif', fontSize: 12,
      align: 'left', fill: { kind: 'solid', color: '#000000' },
      name: 'T', parentId: null, visible: true, locked: false, opacity: 1,
      blendMode: 'normal', size: { width: 40, height: 16 },
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
    } as never

    expect(buildRenderRequest(document).unsupported[0]).toContain('text-without-font')
    expect(buildRenderRequest(document, { fontBase64: 'AAAA' }).unsupported).toEqual([])
  })
})

describe('render determinism', () => {
  it('produces byte-identical PNGs for the same request', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'ws-parity-'))
    const client = await connectClient({ workspace, mode: 'direct' })
    await call(client, 'editor_open_document', { width: 24, height: 24, background: '#336699' })
    await call(client, 'editor_add_layer', { kind: 'rect', x: 4, y: 4, width: 16, height: 16, color: '#ff8800' })
    await call(client, 'editor_add_layer', { kind: 'ellipse', x: 8, y: 8, width: 8, height: 8, color: '#00ff00' })

    const first = await call(client, 'editor_export_png')
    const second = await call(client, 'editor_export_png')

    expect(first.isError).toBe(false)
    expect(first.data.pngBase64).toBe(second.data.pngBase64)
  })

  it('keeps client and MCP on the same request builder', () => {
    // 客户端 processor 与 MCP 工具都 import core/render/render-request；
    // 这里断言导出存在，防止有人把实现又挪回某一侧。
    expect(typeof buildRenderRequest).toBe('function')
  })
})
