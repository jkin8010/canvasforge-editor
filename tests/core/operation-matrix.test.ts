// @vitest-environment node
/**
 * 归属矩阵的守门测试。
 *
 * 它守的不是"矩阵写得对不对"，而是**矩阵不会腐烂**：
 * 新增一个 MCP 工具却忘了在这里登记归属时，这条测试立刻失败。
 * 没有这条，矩阵三个月后就是一份过期文档。
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  OPERATION_MATRIX,
  findOperation,
  isMcpAutonomous,
  operationsByOwner,
} from '../../src/core/capabilities/operation-matrix.js'

const TOOLS_DIR = join(process.cwd(), 'src/mcp/tools')

/** 从源码里抓出所有 `server.registerTool('name'` 的工具名。 */
function registeredMcpTools(): string[] {
  const names = new Set<string>()
  for (const file of readdirSync(TOOLS_DIR)) {
    if (!file.endsWith('.ts')) continue
    const source = readFileSync(join(TOOLS_DIR, file), 'utf8')
    for (const match of source.matchAll(/registerTool\(\s*'([a-z_]+)'/g)) {
      if (match[1]) names.add(match[1])
    }
  }
  return [...names].sort()
}

describe('operation matrix', () => {
  it('declares every registered MCP tool', () => {
    const tools = registeredMcpTools()
    expect(tools.length).toBeGreaterThan(0)
    const missing = tools.filter((tool) => !findOperation('mcp:' + tool))
    expect(missing, '这些 MCP 工具没有在归属矩阵里登记：' + missing.join(', ')).toEqual([])
  })

  it('does not declare phantom MCP tools', () => {
    const tools = new Set(registeredMcpTools())
    const phantom = OPERATION_MATRIX
      .filter((entry) => entry.id.startsWith('mcp:'))
      .map((entry) => entry.id.slice(4))
      .filter((name) => !tools.has(name))
    expect(phantom, '矩阵登记了不存在的工具：' + phantom.join(', ')).toEqual([])
  })

  it('uses a consistent id prefix for its owner', () => {
    for (const entry of OPERATION_MATRIX) {
      if (entry.id.startsWith('mcp:')) {
        expect(['mcp', 'multimodal']).toContain(entry.owner)
      } else if (entry.id.startsWith('ui:')) {
        expect(['human', 'multimodal', 'mcp']).toContain(entry.owner)
      } else {
        throw new Error('未知 id 前缀：' + entry.id)
      }
    }
  })

  it('requires a reason for every entry', () => {
    const empty = OPERATION_MATRIX.filter((entry) => entry.why.trim().length < 6).map((entry) => entry.id)
    expect(empty, '没有写明判定理由：' + empty.join(', ')).toEqual([])
  })

  it('splits creation from drawing for shapes', () => {
    // 形状「创建」归 MCP（参数化），「绘制」归人（手势）——这是本矩阵最容易搞混的一对。
    expect(isMcpAutonomous('editor_add_layer')).toBe(true)
    expect(findOperation('ui:canvasforge.builtin.rectangle')?.owner).toBe('human')
    expect(findOperation('ui:canvasforge.builtin.polygon')?.owner).toBe('human')
  })

  it('marks proposals as multimodal, not autonomous', () => {
    expect(isMcpAutonomous('editor_propose_cutout')).toBe(false)
    expect(findOperation('mcp:editor_propose_cutout')?.owner).toBe('multimodal')
  })

  it('groups operations by owner', () => {
    const total = operationsByOwner('mcp').length + operationsByOwner('multimodal').length + operationsByOwner('human').length
    expect(total).toBe(OPERATION_MATRIX.length)
    expect(operationsByOwner('human').length).toBeGreaterThan(0)
  })
})
