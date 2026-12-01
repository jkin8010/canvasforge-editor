// @vitest-environment node
/**
 * M8 验收：动图导出为 GIF。
 *
 * 用真实 PNG fixture 做两帧，验证产物是合法 GIF89a 并且能被写进工作区。
 */

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'

import { createEditorMcpServer, type EditorMcpServerOptions } from '../../src/mcp/server.js'

const FIXTURE = join(process.cwd(), 'tests/fixtures/png/alpha-padding.png')
const FIXTURE_BASE64 = readFileSync(FIXTURE).toString('base64')

async function connect(options: EditorMcpServerOptions = {}): Promise<Client> {
  const { server } = createEditorMcpServer(options)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'gif-client', version: '1.0.0' })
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

describe('editor_export_gif', () => {
  it('encodes two frames into a GIF89a payload', async () => {
    const client = await connect()
    await call(client, 'editor_open_document', {})

    const result = await call(client, 'editor_export_gif', {
      frames: [
        { pngBase64: FIXTURE_BASE64, delayMs: 120 },
        { pngBase64: FIXTURE_BASE64, delayMs: 120 },
      ],
    })

    expect(result.isError).toBe(false)
    expect(result.data.frameCount).toBe(2)
    expect(result.data.byteSize).toBeGreaterThan(20)

    const bytes = Buffer.from(result.data.gifBase64, 'base64')
    expect(bytes.subarray(0, 6).toString('ascii')).toBe('GIF89a')
  })

  it('writes the GIF into the workspace in direct mode', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'ws-gif-'))
    const client = await connect({ workspace, mode: 'direct' })
    await call(client, 'editor_open_document', {})

    const result = await call(client, 'editor_export_gif', {
      frames: [{ pngBase64: FIXTURE_BASE64, delayMs: 80 }],
      path: 'out.gif',
    })
    expect(result.isError).toBe(false)

    const target = join(workspace, 'out.gif')
    expect(existsSync(target)).toBe(true)
    expect(readFileSync(target).subarray(0, 6).toString('ascii')).toBe('GIF89a')
  })

  it('rejects mismatched frame sizes', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'ws-gif-'))
    const otherPath = join(workspace, 'other.png')
    // 用仓库里另一张不同尺寸的 PNG 作为第二帧
    writeFileSync(otherPath, readFileSync(join(process.cwd(), 'tests/fixtures/png/text-chunks.png')))
    const otherBase64 = readFileSync(otherPath).toString('base64')

    const client = await connect()
    await call(client, 'editor_open_document', {})
    const result = await call(client, 'editor_export_gif', {
      frames: [
        { pngBase64: FIXTURE_BASE64 },
        { pngBase64: otherBase64 },
      ],
    })

    expect(result.isError).toBe(true)
    expect(result.text).toContain('SIZE_MISMATCH')
  })

  it('refuses to write without direct mode', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'ws-gif-'))
    const client = await connect({ workspace, mode: 'proposal' })
    await call(client, 'editor_open_document', {})

    const result = await call(client, 'editor_export_gif', {
      frames: [{ pngBase64: FIXTURE_BASE64 }],
      path: 'out.gif',
    })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('MODE_DENIED')
  })
})
