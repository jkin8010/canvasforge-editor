import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * SEL-HOOK-01 源级守卫：生产源码不得出现 selection/compute 的故障注入钩子。
 *
 * 失败路径只能通过测试注入缝（`SelectionComputeDeps` 的 mock processor）模拟；
 * 生产路径不得读取任何 `globalThis` 注入钩子——否则它会被打进生产 bundle
 *（`scripts/check-production-bundle.mjs` 在构建产物层面兜底）。
 */

const ROOT = resolve(import.meta.dirname, '../..')
const SCAN_ROOTS = ['src', 'playground']
const SCANNED_EXTENSIONS = /\.(ts|tsx|mjs|js)$/
const EXCLUDED_PATH = /(^|\/)(node_modules|dist|test-results|playwright-report)\//
const FORBIDDEN = [
  {
    pattern: /__canvasforgeSelectionComputeFailure/g,
    label: '__canvasforgeSelectionComputeFailure',
  },
  {
    pattern: /__canvasforge[A-Za-z0-9_]*(?:Selection|Compute)[A-Za-z0-9_]*(?:Failure|Inject)/g,
    label: '__canvasforge*A【Selection|Compute】*【Failure|Inject】',
  },
]

function* walk(directory: string): Generator<string> {
  for (const entry of readdirSync(directory)) {
    const absolute = join(directory, entry)
    if (EXCLUDED_PATH.test(`${relative(ROOT, absolute)}/`)) continue
    const stats = statSync(absolute)
    if (stats.isDirectory()) {
      yield* walk(absolute)
    } else if (SCANNED_EXTENSIONS.test(entry) && !entry.endsWith('.d.ts')) {
      yield absolute
    }
  }
}

describe('production sources contain no selection/compute failure injection hooks', () => {
  it('src/** and playground/** never reference the injection hook names', () => {
    const hits: string[] = []
    for (const root of SCAN_ROOTS) {
      const directory = join(ROOT, root)
      for (const file of walk(directory)) {
        const content = readFileSync(file, 'utf8')
        for (const entry of FORBIDDEN) {
          entry.pattern.lastIndex = 0
          const matches = content.match(entry.pattern)
          if (matches) hits.push(`${relative(ROOT, file)}: ${entry.label} × ${matches.length}`)
        }
      }
    }
    expect(hits, `生产源码里出现了故障注入钩子：\n${hits.join('\n')}`).toEqual([])
  })
})
