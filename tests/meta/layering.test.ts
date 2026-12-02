/**
 * 分层守卫：`core` / `engine` / `processor` 是最低三层，不得反向依赖 `react`、`i18n`，
 * `core` 也不得依赖 `engine` / `processor`。
 *
 * 这条规则此前只写在文档里，于是 `engine/leafer` 悄悄 import 了 `react/selection`（形成环）、
 * `core/color/downconvert` 又从 `processor/png16` 取类型。用测试把它钉住，避免再退化。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
const SRC = join(ROOT, 'src')

/** 每一层的禁止前缀（相对 `src/`）。 */
const FORBIDDEN: readonly { readonly from: string; readonly to: readonly string[] }[] = [
  { from: 'core', to: ['engine', 'processor', 'react', 'i18n', 'mcp'] },
  { from: 'engine', to: ['react', 'i18n', 'mcp'] },
  { from: 'processor', to: ['react', 'i18n', 'mcp'] },
]

function filesUnder(directory: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(directory)) {
    const full = join(directory, entry)
    if (statSync(full).isDirectory()) found.push(...filesUnder(full))
    else if (/\.(ts|tsx)$/.test(entry)) found.push(full)
  }
  return found
}

const SPECIFIER = /(?:from\s+|import\s*\(\s*)'([^']+)'/g

function violations(fromLayer: string, forbidden: readonly string[]): string[] {
  const offenders: string[] = []
  for (const file of filesUnder(join(SRC, fromLayer))) {
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(SPECIFIER)) {
      const specifier = match[1]
      if (!specifier || !specifier.startsWith('.')) continue
      const resolved = relative(SRC, resolve(file, '..', specifier)).replace(/\\/g, '/')
      const layer = resolved.split('/')[0]
      if (layer && forbidden.includes(layer)) {
        offenders.push(relative(ROOT, file) + ' -> ' + specifier)
      }
    }
  }
  return offenders
}

/**
 * 同一层内部的桶自引用：`src/core/**` 里写 `import ... from '../index.js'`，
 * 解析回的就是 `src/core/index.ts` 本身——桶反向依赖它的成员，形成环，
 * 也让 tree-shaking 失去意义。成员之间要直接对具体模块说话。
 */
function selfBarrelImports(layer: string): string[] {
  const barrel = resolve(join(SRC, layer, 'index.ts'))
  const offenders: string[] = []
  for (const file of filesUnder(join(SRC, layer))) {
    if (resolve(file) === barrel) continue
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(SPECIFIER)) {
      const specifier = match[1]
      if (!specifier || !specifier.startsWith('.')) continue
      const base = resolve(file, '..', specifier).replace(/\.js$/, '')
      if ([base + '.ts', base + '.tsx', base].some((candidate) => resolve(candidate) === barrel)) {
        offenders.push(relative(ROOT, file) + ' -> ' + specifier)
      }
    }
  }
  return offenders
}

describe('barrel hygiene', () => {
  for (const layer of ['core', 'engine', 'processor']) {
    it(`keeps src/${layer} members off the ${layer} barrel`, () => {
      expect(selfBarrelImports(layer)).toEqual([])
    })
  }
})

describe('source layering', () => {
  for (const rule of FORBIDDEN) {
    it(`keeps src/${rule.from} free of ${rule.to.join(' / ')} imports`, () => {
      expect(violations(rule.from, rule.to)).toEqual([])
    })
  }
})