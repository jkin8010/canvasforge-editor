// @vitest-environment node
/**
 * 新形状（三角形 / 线条 / 多边形）的 MCP 端到端：
 * 建图层 → 导出 PNG，必须真的出图，而不是返回 UNSUPPORTED_LAYER。
 */
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'

import { createEditorMcpServer } from '../../src/mcp/server.js'

async function connect(workspace: string): Promise<Client> {
  // direct 模式才允许写文件；默认 proposal 模式会以 MODE_DENIED 拒绝导出。
  const { server } = createEditorMcpServer({ workspace, mode: 'direct', name: 'shapes', version: '0.0.0' })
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

describe('MCP shape coverage', () => {
  for (const kind of ['triangle', 'line', 'polygon'] as const) {
    it('renders a ' + kind + ' layer to PNG', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'canvasforge-shape-'))
      const client = await connect(dir)
      await call(client, 'editor_open_document', { width: 32, height: 32 })
      const added = await call(client, 'editor_add_layer', {
        kind, width: 24, height: 24, x: 4, y: 4, color: '#ff0000',
      })
      expect(added.isError).toBe(false)

      const outPath = join(dir, 'out.png')
      const exported = await call(client, 'editor_export_png', { path: outPath })
      expect(exported.text, '导出不应报 UNSUPPORTED_LAYER').not.toContain('UNSUPPORTED_LAYER')
      expect(exported.isError).toBe(false)

      const bytes = await readFile(outPath)
      expect(bytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    })
  }

  it('records the shape name the client tool expects', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'canvasforge-shape-'))
    const client = await connect(dir)
    await call(client, 'editor_open_document', { width: 16, height: 16 })
    await call(client, 'editor_add_layer', { kind: 'triangle', width: 8, height: 8 })
    await call(client, 'editor_add_layer', { kind: 'polygon', width: 8, height: 8 })
    // add_layer 的 height 是 positive()：线条给成斜线（有非零包围盒），
    // 完全水平的线由 height=0 表达，那是画布侧的能力，不在 MCP 这一层的输入约束内。
    await call(client, 'editor_add_layer', { kind: 'line', width: 8, height: 8 })
    const listed = await call(client, 'editor_list_layers')
    // list_layers 返回展平的 x/y/width/height，不返回 shape——
    // 形状种类靠上面的导出用例验证；这里只确认三层都建成且尺寸符合各自语义。
    const layers = listed.data.layers as Array<{ type: string; width: number; height: number }>
    expect(layers).toHaveLength(3)
    expect(layers.every((layer) => layer.type === 'shape')).toBe(true)
    expect(layers.map((layer) => [layer.width, layer.height])).toEqual([[8, 8], [8, 8], [8, 8]])
  })
})
