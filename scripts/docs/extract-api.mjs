/**
 * API reference generator.
 *
 * Walks the package "exports" map, resolves each subpath entry to its TypeScript
 * source, and asks the TypeScript compiler for the module public symbols so the
 * generated reference always matches the code that ships in dist/.
 */
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

const KIND_ORDER = ['function', 'class', 'const', 'type', 'enum', 'namespace']
const KIND_LABEL = {
  function: '函数',
  class: '类',
  const: '常量与实例',
  type: '类型别名',
  enum: '枚举',
  namespace: '命名空间',
}

const ENTRY_META = {
  main: { title: '主入口', summary: '默认入口：契约版本号加 core / engine / processor 三个面的再导出。' },
  core: { title: '核心模型', summary: '文档模型、命令与历史、插件注册表、选择集、贴图与资源。' },
  engine: { title: '渲染引擎契约', summary: 'EditorEngine 接口、引擎工厂与 PhotoCraft 引擎实现。' },
  'engine-leafer': { title: 'Leafer 引擎', summary: '基于 leafer-ui 的渲染引擎适配层。' },
  react: { title: 'React 工作区', summary: 'EditorWorkspace 组件、会话 Provider、布局持久化与导出能力。' },
  'react-plugins': { title: 'React 插件', summary: '主机侧扩展点：面板、工具、插件上下文与内置插件工厂。' },
  testing: { title: '测试工具', summary: '给宿主与测试用的内存实现与断言辅助。' },
  processor: { title: '图像处理器', summary: 'Rust WASM 图像处理器客户端、栅格化输入与错误分类。' },
  i18n: { title: '国际化', summary: '无头国际化运行时与 locale 装载。' },
  mcp: { title: 'MCP 服务端', summary: 'Model Context Protocol 服务端装配与无头会话。' },
}

function collapseSnippet(text, maxChars, maxLines) {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/\t/g, '  ').trimEnd()
  let lines = normalized.split('\n').map((line) => line.replace(/\s+$/, ''))
  let truncated = false

  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines)
    truncated = true
  }
  let out = lines.join('\n')
  if (out.length > maxChars) {
    out = out.slice(0, maxChars)
    truncated = true
  }
  return truncated ? out + '\n// …' : out
}

function signatureFor(symbol, decl, checker) {
  const name = decl.name && ts.isIdentifier(decl.name) ? decl.name.text : symbol.getName()

  if (ts.isFunctionDeclaration(decl)) {
    const typeParams = decl.typeParameters
      ? '<' + decl.typeParameters.map((node) => node.getText()).join(', ') + '>'
      : ''
    const params = decl.parameters.map((node) => node.getText()).join(', ')
    const returns = decl.type ? ': ' + decl.type.getText() : ''
    return 'function ' + name + typeParams + '(' + params + ')' + returns
  }

  if (
    ts.isClassDeclaration(decl) ||
    ts.isInterfaceDeclaration(decl) ||
    ts.isTypeAliasDeclaration(decl) ||
    ts.isEnumDeclaration(decl)
  ) {
    return collapseSnippet(decl.getText(), 2600, 34)
  }

  if (ts.isVariableDeclaration(decl)) {
    const type = checker.typeToString(
      checker.getTypeOfSymbolAtLocation(symbol, decl),
      decl,
      ts.TypeFormatFlags.NoTruncation,
    )
    const isConst =
      ts.isVariableDeclarationList(decl.parent) && (decl.parent.flags & ts.NodeFlags.Const) !== 0
    return collapseSnippet((isConst ? 'const ' : 'let ') + name + ': ' + type, 1200, 40)
  }

  if (ts.isModuleDeclaration(decl)) {
    return 'namespace ' + name
  }

  return collapseSnippet(decl.getText(), 800, 12)
}

function kindOf(decl) {
  if (ts.isFunctionDeclaration(decl)) return 'function'
  if (ts.isClassDeclaration(decl)) return 'class'
  if (ts.isInterfaceDeclaration(decl) || ts.isTypeAliasDeclaration(decl)) return 'type'
  if (ts.isEnumDeclaration(decl)) return 'enum'
  if (ts.isModuleDeclaration(decl)) return 'namespace'
  if (ts.isVariableDeclaration(decl)) return 'const'
  return 'other'
}

function docComment(symbol, checker) {
  const parts = symbol.getDocumentationComment(checker)
  const text = ts.displayPartsToString(parts || []).trim()
  if (!text) return ''
  return text.replace(/\r\n?/g, '\n').replace(/\n{2,}/g, '\n\n').trim()
}

function isDeprecated(symbol) {
  return (symbol.getJsDocTags() || []).some((tag) => tag.name === 'deprecated')
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
}

export function resolveEntries(repoRoot) {
  const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
  const entries = []

  for (const [subpath, target] of Object.entries(pkg.exports || {})) {
    if (subpath === './package.json') continue
    const typesPath = typeof target === 'string' ? target : target && (target.types || target.import)
    if (!typesPath || !typesPath.endsWith('.d.ts')) continue
    const sourceGuess = typesPath.replace(/^\.\//, '').replace(/^dist\//, 'src/').replace(/\.d\.ts$/, '.ts')
    const candidates = [sourceGuess, sourceGuess.replace(/\.ts$/, '.tsx')]
    const source = candidates.find((candidate) => existsSync(join(repoRoot, candidate)))
    if (!source) continue
    const bare = subpath === '.' ? 'index' : subpath.replace(/^\.\//, '')
    const slug = subpath === '.' ? 'main' : bare.replace(/\//g, '-')
    entries.push({
      subpath,
      slug,
      specifier: subpath === '.' ? pkg.name : pkg.name + '/' + bare,
      source,
      meta: ENTRY_META[slug] || { title: bare, summary: '' },
    })
  }

  const order = ['main', 'core', 'engine', 'engine-leafer', 'react', 'react-plugins', 'testing', 'processor', 'i18n', 'mcp']
  entries.sort((a, b) => {
    const ai = order.indexOf(a.slug)
    const bi = order.indexOf(b.slug)
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi)
  })

  return { pkg, entries }
}

export function extractApi({ repoRoot = process.cwd(), outDir } = {}) {
  const { pkg, entries } = resolveEntries(repoRoot)
  const configFile = ts.readConfigFile(join(repoRoot, 'tsconfig.json'), ts.sys.readFile)
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, repoRoot)
  const options = { ...parsed.options, noEmit: true, declaration: false, composite: false, incremental: false }
  const program = ts.createProgram({ rootNames: entries.map((entry) => join(repoRoot, entry.source)), options })
  const checker = program.getTypeChecker()
  const pages = []

  for (const entry of entries) {
    const sourceFile = program.getSourceFile(join(repoRoot, entry.source))
    if (!sourceFile) {
      pages.push({ ...entry, symbols: [], count: 0, modules: 0, markdown: '# ' + entry.meta.title })
      continue
    }

    const moduleSymbol = checker.getSymbolAtLocation(sourceFile)
    const exportsList = moduleSymbol ? checker.getExportsOfModule(moduleSymbol) : []
    const seen = new Set()
    const symbols = []

    for (const exported of exportsList) {
      const name = exported.getName()
      if (name === 'default' || seen.has(name)) continue
      seen.add(name)
      let target = exported
      try {
        if (exported.flags & ts.SymbolFlags.Alias) target = checker.getAliasedSymbol(exported)
      } catch {
        target = exported
      }
      const declarations = target.declarations || []
      const decl =
        declarations.find((node) => !ts.isImportSpecifier(node) && !ts.isImportDeclaration(node)) || declarations[0]
      if (!decl) continue
      const kind = kindOf(decl)
      if (kind === 'other') continue
      const file = decl.getSourceFile()
      const line = file.getLineAndCharacterOfPosition(decl.getStart()).line + 1
      let signature = ''
      try {
        signature = stripComments(signatureFor(target, decl, checker))
      } catch {
        signature = name
      }
      symbols.push({
        name,
        kind,
        signature,
        doc: docComment(target, checker) || docComment(exported, checker),
        deprecated: isDeprecated(target),
        file: relative(repoRoot, file.fileName).split('\\').join('/'),
        line,
      })
    }

    symbols.sort((a, b) => a.name.localeCompare(b.name, 'en'))
    const byKind = new Map()
    for (const symbol of symbols) {
      if (!byKind.has(symbol.kind)) byKind.set(symbol.kind, [])
      byKind.get(symbol.kind).push(symbol)
    }
    const modules = new Set(symbols.map((symbol) => symbol.file))
    const bt = String.fromCharCode(96)

    const lines = []
    lines.push('# ' + entry.meta.title)
    lines.push('')
    lines.push('> ' + (entry.meta.summary || '自动生成的 API 参考。'))
    lines.push('')
    lines.push('- 导入路径：' + bt + entry.specifier + bt)
    lines.push('- 源码入口：' + bt + entry.source + bt)
    lines.push('- 导出符号：' + symbols.length + ' 个，来自 ' + modules.size + ' 个模块')
    lines.push('')
    lines.push('本页由 ' + bt + 'pnpm docs:api' + bt + ' 从类型声明实时抽取，不作手工编辑。')
    lines.push('')

    for (const kind of KIND_ORDER) {
      const group = byKind.get(kind)
      if (!group || group.length === 0) continue
      lines.push('## ' + KIND_LABEL[kind] + '（' + group.length + '）')
      lines.push('')
      for (const symbol of group) {
        lines.push('### ' + bt + symbol.name + bt)
        lines.push('')
        lines.push(bt + bt + bt + 'ts')
        lines.push(symbol.signature || symbol.name)
        lines.push(bt + bt + bt)
        lines.push('')
        if (symbol.deprecated) {
          lines.push('> [!WARNING]')
          lines.push('> 已标记为 deprecated，新代码请使用替代项。')
          lines.push('')
        }
        if (symbol.doc) {
          lines.push(symbol.doc)
          lines.push('')
        }
        lines.push('来源：' + bt + symbol.file + ':' + symbol.line + bt)
        lines.push('')
      }
    }

    pages.push({
      ...entry,
      version: pkg.version,
      count: symbols.length,
      modules: modules.size,
      symbols,
      markdown: lines.join('\n'),
    })
  }

  const total = pages.reduce((sum, page) => sum + (page.count || 0), 0)
  const bt = String.fromCharCode(96)
  const indexLines = []
  indexLines.push('# API 参考')
  indexLines.push('')
  indexLines.push('> 按包入口划分，共 ' + pages.length + ' 个入口、' + total + ' 个导出符号，版本 ' + bt + pkg.version + bt + '。')
  indexLines.push('')
  indexLines.push('这些页面在每次构建时用 TypeScript Compiler API 从 ' + bt + 'src/' + bt + ' 抽取，签名不做手工简化。')
  indexLines.push('')
  indexLines.push('| 入口 | 导入路径 | 导出数 | 说明 |')
  indexLines.push('| --- | --- | --- | --- |')
  for (const page of pages) {
    indexLines.push(
      '| [' + page.meta.title + '](./' + page.slug + '.md) | ' + bt + page.specifier + bt + ' | ' + page.count +
        ' | ' + (page.meta.summary || '').replace(/\|/g, '-') + ' |',
    )
  }
  indexLines.push('')
  indexLines.push('## 契约版本')
  indexLines.push('')
  indexLines.push('- 包版本：' + bt + pkg.version + bt)
  indexLines.push('- 契约版本：' + bt + 'EDITOR_CONTRACT_VERSION' + bt + ' 由包入口导出，宿主据此判断兼容性')
  indexLines.push('')

  const indexPage = {
    subpath: 'api',
    slug: 'api-index',
    specifier: pkg.name,
    source: 'package.json',
    meta: { title: 'API 参考', summary: '按入口划分的导出符号总览。' },
    count: total,
    modules: pages.reduce((sum, page) => sum + (page.modules || 0), 0),
    symbols: [],
    markdown: indexLines.join('\n'),
  }

  const result = { version: pkg.version, packageName: pkg.name, pages: [indexPage, ...pages] }

  if (outDir) {
    mkdirSync(outDir, { recursive: true })
    for (const page of result.pages) {
      writeFileSync(join(outDir, page.slug + '.md'), page.markdown, 'utf8')
    }
    writeFileSync(
      join(outDir, 'api.json'),
      JSON.stringify(
        {
          version: pkg.version,
          packageName: pkg.name,
          entries: result.pages.map((page) => ({
            slug: page.slug,
            specifier: page.specifier,
            source: page.source,
            title: page.meta.title,
            count: page.count || 0,
            symbols: (page.symbols || []).map((symbol) => ({
              name: symbol.name,
              kind: symbol.kind,
              file: symbol.file,
              line: symbol.line,
              deprecated: symbol.deprecated,
            })),
          })),
        },
        null,
        2,
      ),
      'utf8',
    )
  }

  return result
}

if (process.argv[1] && process.argv[1].endsWith('extract-api.mjs')) {
  const outDir = process.argv[2] || join(process.cwd(), '.docs-cache/api')
  const result = extractApi({ outDir })
  const total = result.pages.reduce((sum, page) => sum + (page.count || 0), 0)
  console.log('[docs:api] ' + result.packageName + '@' + result.version + ' → ' + result.pages.length + ' 页 / ' + total + ' 符号 → ' + outDir)
}
