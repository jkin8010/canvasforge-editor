#!/usr/bin/env node
/**
 * publiccheck：公开边界闸门。
 *
 * 规则来自仓库根的 `publiccheck.config.json`；没有配置、配置损坏或缺少必需键时
 * **fail closed**（退出码 2），绝不静默通过。
 *
 * 用法：
 *   node scripts/publiccheck.mjs                # 扫描 git 跟踪的全部文件
 *   node scripts/publiccheck.mjs --json         # 只输出 JSON 摘要
 *   node scripts/publiccheck.mjs --all          # 扫描工作区全部文件（含未跟踪，排除 node_modules 等）
 *   node scripts/publiccheck.mjs --config <p>   # 指定配置文件
 *
 * 退出码：0 = 通过；1 = 命中禁止项；2 = 配置缺失/损坏/扫描器自身错误。
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const wantJson = args.includes('--json')
const scanAll = args.includes('--all')
const configFlag = args.indexOf('--config')
const configPath = configFlag >= 0 && args[configFlag + 1]
  ? resolve(process.cwd(), args[configFlag + 1])
  : join(ROOT, 'publiccheck.config.json')

function fail(message, code = 2) {
  console.error('publiccheck: ' + message)
  process.exit(code)
}

if (!existsSync(configPath)) fail('缺少配置文件 ' + configPath + '（fail closed）')

let config
try {
  config = JSON.parse(readFileSync(configPath, 'utf8'))
} catch (error) {
  fail('配置无法解析：' + error.message + '（fail closed）')
}
if (!config || typeof config !== 'object') fail('配置为空（fail closed）')
for (const key of ['version', 'exclude', 'denyTermsB64', 'denyPatterns']) {
  if (!(key in config)) fail('配置缺少必需键 ' + key + '（fail closed）')
}
if (!Array.isArray(config.exclude) || !Array.isArray(config.denyTermsB64) || !Array.isArray(config.denyPatterns)) {
  fail('配置键类型错误（fail closed）')
}

const terms = config.denyTermsB64.map((entry) => {
  if (typeof entry !== 'string' || entry.length === 0) fail('denyTermsB64 含非法条目（fail closed）')
  const decoded = Buffer.from(entry, 'base64').toString('utf8').trim()
  if (decoded.length === 0) fail('denyTermsB64 含空条目（fail closed）')
  return decoded.toLowerCase()
})

const patterns = config.denyPatterns.map((entry) => {
  if (!entry || typeof entry.pattern !== 'string' || typeof entry.label !== 'string') {
    fail('denyPatterns 条目必须含 label/pattern（fail closed）')
  }
  try {
    return { label: entry.label, re: new RegExp(entry.pattern, entry.flags ?? '') }
  } catch (error) {
    fail('denyPatterns 正则非法 ' + entry.label + '：' + error.message + '（fail closed）')
  }
})

const allow = Array.isArray(config.allow) ? config.allow : []

function isExcluded(rel) {
  const normalized = rel.split(sep).join('/')
  return config.exclude.some((rule) => {
    const trimmed = String(rule).replace(/^\.\//, '')
    if (trimmed.endsWith('/')) return normalized === trimmed.slice(0, -1) || normalized.startsWith(trimmed)
    return normalized === trimmed || normalized.startsWith(trimmed + '/')
  })
}

function walk(dir, acc) {
  for (const entry of readdirSync(dir)) {
    const abs = join(dir, entry)
    const rel = relative(ROOT, abs) || entry
    if (isExcluded(rel)) continue
    const st = statSync(abs)
    if (st.isDirectory()) walk(abs, acc)
    else if (st.isFile()) acc.push(rel)
  }
  return acc
}

function gitTracked() {
  try {
    const out = execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    return out.split('\0').filter(Boolean)
  } catch {
    return null
  }
}

const tracked = scanAll ? null : gitTracked()
if (!scanAll && tracked === null) fail('不是 git 仓库且未指定 --all（fail closed）')
const files = (tracked ?? walk(ROOT, []))
  .filter((rel) => existsSync(join(ROOT, rel)))
  .filter((rel) => !isExcluded(rel))

function isAllowed(rel, hit) {
  return allow.some((entry) => {
    if (!entry || typeof entry.path !== 'string' || typeof entry.match !== 'string') return false
    if (entry.path !== rel && !rel.startsWith(entry.path.replace(/\/$/, '') + '/')) return false
    return hit.toLowerCase().includes(entry.match.toLowerCase())
  })
}

const findings = []
const scanned = []
for (const rel of files) {
  let buffer
  try {
    buffer = readFileSync(join(ROOT, rel))
  } catch {
    continue
  }
  if (buffer.length > 8 * 1024 * 1024) continue
  const text = buffer.toString('utf8')
  const lower = text.toLowerCase()
  scanned.push(rel)

  for (const term of terms) {
    let index = lower.indexOf(term)
    while (index !== -1) {
      const context = text.slice(Math.max(0, index - 60), Math.min(text.length, index + term.length + 60)).replace(/\s+/g, ' ')
      const hit = { path: rel, kind: 'term', label: 'deny-term', context }
      if (!isAllowed(rel, context)) findings.push(hit)
      index = lower.indexOf(term, index + term.length)
    }
  }
  for (const { label, re } of patterns) {
    re.lastIndex = 0
    const match = re.exec(text)
    if (!match) continue
    const context = text.slice(Math.max(0, match.index - 60), Math.min(text.length, match.index + match[0].length + 60)).replace(/\s+/g, ' ')
    if (!isAllowed(rel, context)) findings.push({ path: rel, kind: 'pattern', label, context })
  }
}

const summary = {
  config: relative(ROOT, configPath) || configPath,
  scannedFiles: scanned.length,
  denyTerms: terms.length,
  denyPatterns: patterns.length,
  allowEntries: allow.length,
  findings: findings.length,
  byLabel: findings.reduce((acc, f) => ({ ...acc, [f.label]: (acc[f.label] ?? 0) + 1 }), {}),
  samples: findings.slice(0, 20).map((f) => ({ path: f.path, label: f.label, context: f.context }))
}

if (wantJson) {
  console.log(JSON.stringify(summary, null, 2))
} else {
  console.log('publiccheck: ' + scanned.length + ' files scanned, ' + terms.length + ' deny terms, ' + patterns.length + ' deny patterns')
  if (findings.length === 0) {
    console.log('publiccheck: PASS (0 findings)')
  } else {
    console.log('publiccheck: FAIL (' + findings.length + ' findings)')
    for (const f of summary.samples) console.log('  - ' + f.path + ' [' + f.label + '] ' + f.context)
  }
}

process.exit(findings.length === 0 ? 0 : 1)