#!/usr/bin/env node
/**
 * MCP 冒烟脚本：真起一个 stdio 子进程，走完整协议。
 *
 *   node scripts/smoke-mcp.mjs
 *
 * 退出码 0 表示：工具列表非空、能开文档、能加图层、能读回上下文。
 */

import { copyFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const repoRoot = resolve(import.meta.dirname, '..')
const workspace = mkdtempSync(join(tmpdir(), 'editor-mcp-smoke-'))
// 用仓库里的真实 fixture，而不是手写 base64：手写的 PNG 一旦字节有偏差，
// 冒烟会失败在解码上，掩盖真正的回归。
copyFileSync(join(repoRoot, 'tests/fixtures/png/alpha-padding.png'), join(workspace, 'photo.png'))

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [join(repoRoot, 'bin/editor-mcp.mjs'), '--workspace', workspace, '--mode', 'direct'],
})

const client = new Client({ name: 'smoke', version: '1.0.0' })

function parse(result) {
  return JSON.parse(result.content?.[0]?.text ?? '{}')
}

try {
  await client.connect(transport)

  const { tools } = await client.listTools()
  if (!tools?.length) throw new Error('工具列表为空')
  console.log('tools:', tools.map((t) => t.name).join(', '))

  const opened = parse(await client.callTool({ name: 'editor_open_document', arguments: { width: 64, height: 48 } }))
  console.log('opened:', JSON.stringify(opened))

  // 导入真实 PNG，再从文档渲染出成品图（不是打桩）。
  const imported = parse(await client.callTool({
    name: 'editor_import_image',
    arguments: { path: 'photo.png', x: 4, y: 4 },
  }))
  console.log('imported:', JSON.stringify(imported))

  const rendered = parse(await client.callTool({ name: 'editor_export_png', arguments: { path: 'smoke.png' } }))
  console.log('rendered bytes:', rendered.saved?.bytes)

  const saved = parse(await client.callTool({ name: 'editor_save', arguments: { path: 'smoke-project.json' } }))
  console.log('saved bytes:', saved.saved?.bytes)

  const context = parse(await client.callTool({ name: 'editor_get_context', arguments: {} }))
  if (context.canvas.width !== 64) throw new Error('画布尺寸不符')
  if (!context.layerCount) throw new Error('图层未写入')

  console.log('SMOKE OK')
  await client.close()
  process.exit(0)
} catch (error) {
  console.error('SMOKE FAILED:', error?.message ?? error)
  process.exit(1)
}
