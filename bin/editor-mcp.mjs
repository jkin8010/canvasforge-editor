#!/usr/bin/env node
/**
 * editor-mcp：以 stdio 方式启动 MCP 服务。
 *
 * 用法：
 *   editor-mcp --workspace ./project                # proposal（默认）：只提案，不写文件
 *   editor-mcp --workspace ./project --mode direct  # 允许 save 写文件（限 workspace 内）
 *   editor-mcp                                      # 无工作区：只能新建/编辑内存文档
 *
 * 使用前需要构建：pnpm build（产物在 dist/）。
 */

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'

import { createEditorMcpServer } from '../dist/mcp/server.js'

function readArg(name, fallback) {
  const index = process.argv.indexOf('--' + name)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback
}

const workspace = readArg('workspace', undefined)
const mode = readArg('mode', 'proposal')

if (mode !== 'proposal' && mode !== 'direct') {
  console.error('editor-mcp: --mode 只接受 proposal 或 direct')
  process.exit(1)
}

const { server } = createEditorMcpServer({
  version: process.env.npm_package_version ?? '0.0.0',
  workspace,
  mode,
})
await server.connect(new StdioServerTransport())
