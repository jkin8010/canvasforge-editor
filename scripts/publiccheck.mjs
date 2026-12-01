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
 * Allowlist：`allow` 每条规则由 `label` +（`pattern` 正则 | `match` 子串）+ 可选 `path` 前缀组成。
 * 允许规则只放行**它自己匹配到的那一段文本**：命中区间必须完整包住禁止项命中区间，同一行
 * 其余文字仍照常扫描（避免「行里出现扩展名就把整行放行」）。命中允许规则时**逐条打印**
 * `allow [label] file:line`，绝不静默通过；只有未命中任何允许区间的命中才算 finding。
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
    // 统一加 `g`：扫描循环按 lastIndex 前进，非 global 正则会让 exec 反复返回同一处命中。
    const flags = entry.flags ?? ''
    return { label: entry.label, re: new RegExp(entry.pattern, flags.includes('g') ? flags : flags + 'g') }
  } catch (error) {
    fail('denyPatterns 正则非法 ' + entry.label + '：' + error.message + '（fail closed）')
  }
})

const allow = (Array.isArray(config.allow) ? config.allow : []).map((entry) => {
  if (!entry || typeof entry.label !== 'string' || entry.label.length === 0) {
    fail('allow 条目必须含 label（fail closed）')
  }
  const hasPattern = typeof entry.pattern === 'string'
  const hasMatch = typeof entry.match === 'string'
  if (hasPattern === hasMatch) fail('allow 条目 ' + entry.label + ' 必须且只能含 pattern 或 match（fail closed）')
  const spec = {
    label: entry.label,
    path: typeof entry.path === 'string' ? entry.path.replace(/\/$/, '') : undefined,
  }
  if (hasPattern) {
    try {
      const gflags = entry.flags ?? ''
      spec.globalRegex = new RegExp(entry.pattern, gflags.includes('g') ? gflags : gflags + 'g')
    } catch (error) {
      fail('allow 正则非法 ' + entry.label + '：' + error.message + '（fail closed）')
    }
  } else {
    spec.match = entry.match.toLowerCase()
  }
  return spec
})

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

/** 行号定位：先建行首索引，避免逐命中重扫全文。 */
function lineLocator(text) {
  const starts = [0]
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) starts.push(index + 1)
  }
  return (offset) => {
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const mid = (low + high + 1) >> 1
      if (starts[mid] <= offset) low = mid
      else high = mid - 1
    }
    const start = starts[low]
    const end = text.indexOf('\n', start)
    return { line: low + 1, start, text: text.slice(start, end === -1 ? text.length : end) }
  }
}

/**
 * 只放行允许规则自己匹配到的那一段：禁止项命中区间必须完整落在某个允许区间内。
 * 行内其余文字照常判定，避免「一行里出现 `.mopng` 就把整行（含姓名/内部标识）放行」。
 */
function matchAllow(rel, lineText, offset, length) {
  for (const entry of allow) {
    if (entry.path && !(rel === entry.path || rel.startsWith(entry.path + '/'))) continue
    if (entry.globalRegex) {
      entry.globalRegex.lastIndex = 0
      let span = entry.globalRegex.exec(lineText)
      while (span) {
        if (span[0].length > 0 && offset >= span.index && offset + length <= span.index + span[0].length) {
          return entry
        }
        if (span[0].length === 0) entry.globalRegex.lastIndex += 1
        span = entry.globalRegex.exec(lineText)
      }
    } else if (entry.match) {
      const lowerLine = lineText.toLowerCase()
      let at = lowerLine.indexOf(entry.match)
      while (at !== -1) {
        if (offset >= at && offset + length <= at + entry.match.length) return entry
        at = lowerLine.indexOf(entry.match, at + entry.match.length)
      }
    }
  }
  return undefined
}

function clean(lineText) {
  return lineText.replace(/\s+/g, ' ').trim().slice(0, 160)
}

const findings = []
const allowedHits = []
const allowedSeen = new Set()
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
  const locate = lineLocator(text)
  scanned.push(rel)

  const record = (index, label, matched) => {
    const { line, start: lineStart, text: lineText } = locate(index)
    const allowEntry = matchAllow(rel, lineText, index - lineStart, matched.length)
    if (allowEntry) {
      const key = rel + ':' + line + ':' + allowEntry.label
      if (!allowedSeen.has(key)) {
        allowedSeen.add(key)
        allowedHits.push({ path: rel, line, label: allowEntry.label, matched, context: clean(lineText) })
      }
      return
    }
    findings.push({ path: rel, line, label, matched, context: clean(lineText) })
  }

  for (const term of terms) {
    let index = lower.indexOf(term)
    while (index !== -1) {
      record(index, 'deny-term', term)
      index = lower.indexOf(term, index + term.length)
    }
  }
  for (const { label, re } of patterns) {
    re.lastIndex = 0
    let match = re.exec(text)
    while (match) {
      record(match.index, label, match[0])
      if (match[0].length === 0) re.lastIndex += 1
      match = re.exec(text)
    }
  }
}

const summary = {
  config: relative(ROOT, configPath) || configPath,
  scannedFiles: scanned.length,
  denyTerms: terms.length,
  denyPatterns: patterns.length,
  allowEntries: allow.length,
  findings: findings.length,
  allowedHits: allowedHits.length,
  byLabel: findings.reduce((acc, f) => ({ ...acc, [f.label]: (acc[f.label] ?? 0) + 1 }), {}),
  allowedByLabel: allowedHits.reduce((acc, f) => ({ ...acc, [f.label]: (acc[f.label] ?? 0) + 1 }), {}),
  samples: findings.slice(0, 20),
  allowed: allowedHits,
}

if (wantJson) {
  console.log(JSON.stringify(summary, null, 2))
} else {
  console.log('publiccheck: ' + scanned.length + ' files scanned, ' + terms.length + ' deny terms, '
    + patterns.length + ' deny patterns, ' + allow.length + ' allow rules')
  if (allowedHits.length > 0) {
    console.log('publiccheck: allowlist hits (each printed, not silent)')
    for (const hit of allowedHits) {
      console.log('  allow [' + hit.label + '] ' + hit.path + ':' + hit.line + '  ' + hit.matched)
    }
  }
  if (findings.length === 0) {
    console.log('publiccheck: PASS (0 findings, ' + allowedHits.length + ' allowlisted hits)')
  } else {
    console.log('publiccheck: FAIL (' + findings.length + ' findings)')
    for (const f of summary.samples) console.log('  - ' + f.path + ':' + f.line + ' [' + f.label + '] ' + f.context)
  }
}

process.exit(findings.length === 0 ? 0 : 1)