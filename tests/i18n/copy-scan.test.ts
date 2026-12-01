// I18N-01c：CI 文案扫描门禁（规范 §5）。
//
// 扫 `src/react/**` 与 `playground/**` 的 **`.tsx`**（JSX 文本与 JSX 属性只可能出现在这里；
// 生成的 `playground/dist/**` 排除）。三条规则：
//   1. `text`：JSX 文本节点（`>文案</`）；
//   2. `attribute`：`aria-label` / `title` / `placeholder` / `alt` / `label` 在 JSX 标签内的字面量；
//   3. `expression`：JSX 表达式容器（`{...}`）里带空格或中日韩文字的字符串字面量 ——
//      三目/条件文案的形态，正是 I18N-01b 遗留的「保存 Mask」/「Rust 正在处理…」那类漏网字符串；
//   4. `text`（混排）：JSX 元素 children 里**文本片段与表达式相邻**的形态 —— 例如
//      `<p>Mask processing failed: {processorError}</p>`（FIX-P2-2 之前门禁漏掉的就是这一类）。
//
// 允许列表**逐条带原因**，且每条必须命中至少一个真实 finding（陈旧条目直接失败），
// 所以它不会退化成「为了变绿而堆豁免」。当前列表为空：迁移完成后树内已没有需要豁免的硬编码文案。
//
// 已知边界（有意不覆盖，避免误报）：不含空格也不含中日韩文字的单个英文单词字面量（例如三目里的
// `'Enabled'`）、**跨行**的 JSX 文本/表达式容器（混排规则只覆盖同一行内的相邻片段）、
// 以及注释（注释不是用户可见文案）。
//
// 与既有门禁的分工：key 完整性/插值一致性/fallback/懒加载由 `tests/i18n/service.test.ts` 覆盖；
// 本文件只补「源码里还有没有未包裹文案」这一维度，外加复用同一条严格 `t()` 解析来验证树内所有
// 字面量 key 在两个基础语言包里都存在（缺 key 为零）。
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

import { createI18n, createMemoryLocaleStorage } from '../../src/i18n/index.js'

const ROOT = resolve(import.meta.dirname, '../..')
const SCAN_ROOTS = ['src/react', 'playground']
const SCANNED_FILE = /\.tsx$/
const EXCLUDED_PATH = /(^|\/)dist\//
// 文案判定：2 个以上拉丁字母/汉字，**或**任意一个汉字（"项"这种单字片段也是文案）；
// 单个拉丁字母（`T`、`M`、快捷键 `K`）不算。
const COPY_CHARACTERS = /[A-Za-z\u4e00-\u9fff]{2}|[\u4e00-\u9fff]/
const EXPRESSION_COPY = /[ \u4e00-\u9fff]/
/** 表达式容器若是这些属性（或 `data-*`）的值，则内容不是文案。 */
const NON_COPY_EXPRESSION_ATTRIBUTE = /(className|class|style|role|type|name|value|id|key|ref|src|href|accept|data-[\w-]+)\s*=\s*$/
/** JSX 标签内的 `>文案</`；收尾必须是真正的闭合标签，避免把 TS 泛型/类型注解当成 JSX 文本。 */
const JSX_TEXT = /<\/?[A-Za-z][\w.:-]*(?:\s[^<>]*)?>([^<>{}]+)<\//g
/** 混排 A：`<p>文案{表达式}` —— 文本片段紧跟在开标签之后、表达式之前。 */
const JSX_TEXT_BEFORE_EXPRESSION = /<[A-Za-z][\w.:-]*(?:\s[^<>]*)?>([^<>{}]*)\{/g
/** 混排 B：`}文案</p>` —— 文本片段紧跟在表达式之后、**真正的闭合标签**之前。 */
const JSX_TEXT_AFTER_EXPRESSION = /\}([^<>{}]*)<\/[A-Za-z]/g
const KEY_LITERAL = /^[a-z][\w-]*(?:\.[\w-]+)+$/

export interface Finding {
  file: string
  line: number
  rule: 'text' | 'attribute' | 'expression'
  value: string
}

interface AllowlistEntry {
  rule: Finding['rule']
  file?: RegExp
  value: RegExp
  reason: string
}

/**
 * 允许列表：**每条都必须带原因**，且必须命中至少一个真实 finding（见最后一个用例）。
 * 当前为空 —— 如果将来要加，先问「这条为什么不是用户可见文案 / 为什么不能进 key」。
 */
const ALLOWLIST: readonly AllowlistEntry[] = []

/** 去掉注释：块注释（含 JSX 的注释块）与行注释。测试专用启发式，够用即可。 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, (match, prefix: string) => prefix + ' '.repeat(match.length - prefix.length))
}

/**
 * 命中位置是否是**真正的 JSX 标签起点**（而不是 TS 泛型，如 `ReadonlySet<string>`）：
 * `<` 前面不能是标识符字符。
 */
function isJsxTagStart(line: string, index: number): boolean {
  if (index === 0) return true
  return !/[A-Za-z0-9_$>]/.test(line[index - 1]!)
}

/** 命中位置是否处在 JSX 标签内部（属性位置），而不是函数签名/比较运算里的 `label = ...`。 */
function insideJsxTag(line: string, index: number): boolean {
  const before = line.slice(0, index)
  const lastOpen = before.lastIndexOf('<')
  if (lastOpen === -1) return false
  if (before[lastOpen + 1] === '/') return false
  return before.indexOf('>', lastOpen) === -1
}

/** `{...}` 容器（同行、括号配平）在行内的区间。 */
function expressionSpans(line: string): Array<[number, number]> {
  const spans: Array<[number, number]> = []
  let depth = 0
  let start = -1
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (char === '{') {
      if (depth === 0) start = index
      depth += 1
    } else if (char === '}' && depth > 0) {
      depth -= 1
      if (depth === 0) {
        spans.push([start, index])
        start = -1
      }
    }
  }
  return spans
}

export function scanSource(file: string, source: string): Finding[] {
  const findings: Finding[] = []
  const lines = stripComments(source).split('\n')
  lines.forEach((line, index) => {
    const lineNumber = index + 1

    for (const match of line.matchAll(JSX_TEXT)) {
      if (!isJsxTagStart(line, match.index)) continue
      const value = match[1]!.trim()
      if (COPY_CHARACTERS.test(value)) findings.push({ file, line: lineNumber, rule: 'text', value })
    }

    // 混排：同一元素 children 里"文本 + 表达式"相邻的文本片段（两边都查）。
    // - A 侧必须真的以 JSX 标签开头（排除 TS 泛型 `ReadonlySet<string>`）；
    // - 片段必须含空格或汉字（排除 `=> setDrawingStyle(` 这类纯代码片段）。
    const mixedPatterns: Array<{ pattern: RegExp; requireTagStart: boolean }> = [
      { pattern: JSX_TEXT_BEFORE_EXPRESSION, requireTagStart: true },
      { pattern: JSX_TEXT_AFTER_EXPRESSION, requireTagStart: false },
    ]
    for (const { pattern, requireTagStart } of mixedPatterns) {
      for (const match of line.matchAll(pattern)) {
        if (requireTagStart && !isJsxTagStart(line, match.index)) continue
        const value = match[1]!.trim()
        if (COPY_CHARACTERS.test(value) && EXPRESSION_COPY.test(value)) {
          findings.push({ file, line: lineNumber, rule: 'text', value })
        }
      }
    }

    for (const match of line.matchAll(/\b(aria-label|title|placeholder|alt|label)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
      const value = (match[3] ?? match[4] ?? '').trim()
      if (!COPY_CHARACTERS.test(value)) continue
      if (!insideJsxTag(line, match.index)) continue
      findings.push({ file, line: lineNumber, rule: 'attribute', value })
    }

    for (const [start, end] of expressionSpans(line)) {
      if (NON_COPY_EXPRESSION_ATTRIBUTE.test(line.slice(0, start))) continue
      for (const match of line.slice(start, end + 1).matchAll(/(["'])([^"'\n]*)\1/g)) {
        const value = match[2]!.trim()
        if (COPY_CHARACTERS.test(value) && EXPRESSION_COPY.test(value)) {
          findings.push({ file, line: lineNumber, rule: 'expression', value })
        }
      }
    }
  })
  return findings
}

function sourceFiles(directory: string): string[] {
  const absolute = join(ROOT, directory)
  if (!statSync(absolute).isDirectory()) return []
  return readdirSync(absolute).flatMap((entry) => {
    const path = join(absolute, entry)
    const relativePath = relative(ROOT, path)
    if (statSync(path).isDirectory()) return EXCLUDED_PATH.test(`${relativePath}/`) ? [] : sourceFiles(relativePath)
    return SCANNED_FILE.test(entry) ? [relativePath] : []
  })
}

export function scannedFiles(): string[] {
  return SCAN_ROOTS.flatMap((directory) => sourceFiles(directory))
}

export function scanTree(): Finding[] {
  return scannedFiles().flatMap((file) => scanSource(file, readFileSync(join(ROOT, file), 'utf8')))
}

/** 树内所有**字面量** `t('...')` / `plural('...')` key（模板拼接 key 见文件头边界）。 */
export function collectUsedKeys(): Array<{ file: string; key: string }> {
  return scannedFiles().flatMap((file) => {
    const source = stripComments(readFileSync(join(ROOT, file), 'utf8'))
    return [...source.matchAll(/\b(?:t|plural)\(\s*'([^']+)'/g)]
      .map((match) => match[1]!)
      .filter((key) => KEY_LITERAL.test(key))
      .map((key) => ({ file, key }))
  })
}

function applyAllowlist(findings: readonly Finding[], allowlist: readonly AllowlistEntry[]): Finding[] {
  return findings.filter((finding) => !allowlist.some((entry) =>
    entry.rule === finding.rule
    && (entry.file === undefined || entry.file.test(finding.file))
    && entry.value.test(finding.value)))
}

describe('CI copy scan gate', () => {
  it('scans a non trivial set of files', () => {
    const files = scannedFiles()
    expect(files.length, '扫描范围为空会让门禁空转变绿').toBeGreaterThan(20)
    expect(files.some((file) => file.startsWith('src/react/'))).toBe(true)
    expect(files.some((file) => file.startsWith('playground/'))).toBe(true)
    expect(files.some((file) => file.includes('/dist/'))).toBe(false)
  })

  it('finds no hardcoded user visible copy outside the allowlist', () => {
    const unexpected = applyAllowlist(scanTree(), ALLOWLIST)
    expect(
      unexpected.map((finding) => `${finding.file}:${finding.line} [${finding.rule}] ${finding.value}`),
      '未包裹的用户可见文案必须迁到 i18n key（或在允许列表里说明原因）',
    ).toEqual([])
  })

  it('flags every historical regression it was written for (falsifiability)', () => {
    // 这些正是 I18N-01b/01c 修掉、且明确不想再引入的形态：迁回字面量时门禁必须失败。
    const planted: Array<{ rule: Finding['rule']; source: string; value: string }> = [
      { rule: 'text', source: 'return <span>导入 PNG（Rust 解码）</span>\n', value: '导入 PNG（Rust 解码）' },
      { rule: 'text', source: 'return <button type="button" onClick={fit}>Fit</button>\n', value: 'Fit' },
      { rule: 'attribute', source: '  <button type="button" aria-label="Increase value" />\n', value: 'Increase value' },
      { rule: 'attribute', source: '  <span title="双击编辑 Mask" />\n', value: '双击编辑 Mask' },
      { rule: 'attribute', source: "  <img alt='Mask preview' />\n", value: 'Mask preview' },
      { rule: 'expression', source: "  <button aria-label={collapsed ? 'Expand dock' : 'Collapse dock'} />\n", value: 'Expand dock' },
      { rule: 'expression', source: "  <button>{busy ? 'Rust 正在处理…' : '保存 Mask'}</button>\n", value: 'Rust 正在处理…' },
      // FIX-P2-2 之前漏掉的那一类：同一元素 children 里"文本 + 表达式"混排。
      { rule: 'text', source: '  <p>Mask processing failed: {processorError}</p>\n', value: 'Mask processing failed:' },
      { rule: 'text', source: '  <span>共 {count} 项</span>\n', value: '共' },
      { rule: 'text', source: '  <span>{count} 项</span>\n', value: '项' },
    ]
    for (const item of planted) {
      const findings = scanSource('src/react/Planted.tsx', item.source)
      expect(
        findings.some((finding) => finding.rule === item.rule && finding.value === item.value),
        `门禁漏报：${item.source.trim()}`,
      ).toBe(true)
    }

    // 反向：已包裹的 key、非文案属性、函数默认参数、单字母字形都不得误报。
    const clean = [
      "  <button aria-label={t('editor.action.undo')} />",
      "  <span>{t('editor.playground.importLabel')}</span>",
      "  <div className={major ? 'canvasforge-ruler-tick canvasforge-ruler-major' : 'canvasforge-ruler-tick'} />",
      '  <span className="canvasforge-layer-name">{layer.name}</span>',
      "const label = 'Edit'",
      '  async (patches: readonly DocumentPatch[], label = "Apply processed image") => {',
      '  <text x="16" y="18">T</text>',
      // 混排规则的反向用例：纯表达式、className 值、快捷键符号、单字母、空表达式都不得误报。
      '  <p>{processorError}</p>',
      '  <div className="canvasforge-playground-field canvasforge-playground-locale">{value}</div>',
      "  <span>{t('editor.action.undo')}</span>",
      '  <span>⌘K</span>',
      '  <span>{a}{b}</span>',
      "  <span>{''}</span>",
      '  <div data-canvasforge-region="playground-lab" aria-label={label}>{children}</div>',
      // 修复误报时用到过的真实形态：TS 泛型不是 JSX 标签，箭头函数体不是 children 文案。
      'function flattenLayerTree(document: EditorDocument, collapsedGroups: ReadonlySet<string>): LayerNode[] {',
      'function getPointerPressure(event: React.PointerEvent<HTMLDivElement>): number | undefined {',
      '  <DrawingColor id="fill" label={t(\'x\')} value={style.fill} onChange={(fill) => setDrawingStyle({ fill })} />',
    ]
    for (const source of clean) {
      expect(scanSource('src/react/Clean.tsx', source), `门禁误报：${source.trim()}`).toEqual([])
    }
  })

  it('filters allowlisted findings and reports the rest', () => {
    const findings = scanSource('src/react/Sample.tsx', '  <span>Plant this copy</span>\n  <span>Allow this copy</span>\n')
    expect(findings.map((finding) => finding.value)).toEqual(['Plant this copy', 'Allow this copy'])
    const allowlist: AllowlistEntry[] = [{ rule: 'text', value: /Allow this copy/, reason: '合成用例：验证允许列表只豁免命中项' }]
    expect(applyAllowlist(findings, allowlist).map((finding) => finding.value)).toEqual(['Plant this copy'])
    expect(applyAllowlist(findings, [{ rule: 'attribute', value: /Allow this copy/, reason: '规则不同不应命中' }])).toHaveLength(2)
  })

  it('keeps every allowlist entry justified and in use', () => {
    const findings = scanTree()
    for (const entry of ALLOWLIST) {
      expect(entry.reason.trim().length, `允许列表条目缺少原因：${entry.value}`).toBeGreaterThan(8)
      expect(
        findings.some((finding) => applyAllowlist([finding], [entry]).length === 0),
        `允许列表条目已经用不上了（陈旧豁免）：${entry.value}`,
      ).toBe(true)
    }
  })

  it('resolves every literal translation key used in the scanned tree in both base locales', () => {
    const used = collectUsedKeys()
    expect(used.length, '没有解析到任何 t() 字面量 key，说明收集逻辑失效').toBeGreaterThan(20)
    for (const locale of ['zh-CN', 'en-US']) {
      // 严格模式：缺 key 会抛 MissingI18nKeyError，而不是静默回退。
      const i18n = createI18n({ locale, browserLocale: locale, storage: createMemoryLocaleStorage(), strict: true })
      for (const { file, key } of used) {
        expect(() => i18n.t(key), `${file} 使用了未定义的 key "${key}"（locale ${locale}）`).not.toThrow()
      }
    }
  })
})
