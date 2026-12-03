import fs from 'node:fs'
import path from 'node:path'
import { renderMarkdown, slugify, escapeHtml, firstHeading } from './markdown.mjs'

const MD_EXT = /\.md$/i

/** 读取配置，补全默认值。 */
export function loadConfig(repoRoot) {
  const raw = fs.readFileSync(path.join(repoRoot, 'docs-site.config.json'), 'utf8')
  const config = JSON.parse(raw)
  return {
    ...config,
    repo: config.repo ?? '',
    sections: config.sections.map((section, index) => ({ ...section, sectionIndex: index })),
  }
}

function readFileSafe(file) {
  try { return fs.readFileSync(file, 'utf8') } catch { return null }
}

function listMarkdown(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && MD_EXT.test(entry.name))
      .map((entry) => entry.name)
  } catch { return [] }
}

function readHeading(file) {
  const markdown = readFileSafe(file)
  return markdown ? firstHeading(markdown) : null
}

function toSlug(file) {
  return path.basename(file).replace(MD_EXT, '')
}

function titleFromMarkdown(markdown, fallback) {
  const match = markdown.match(/^#\s+(.+)$/m)
  return match ? match[1].trim() : fallback
}

/** 收集 section 下的文件，README/index 排首位，其余按 order 列表再按字母。 */
function orderFiles(files, preferred = []) {
  const list = Array.isArray(preferred) ? preferred : []
  const rank = (name) => {
    const slug = toSlug(name)
    if (/^(readme|index)$/i.test(slug)) return -2
    const index = list.indexOf(slug)
    return index === -1 ? 999 : index
  }
  return [...files].sort((a, b) => {
    const diff = rank(a) - rank(b)
    return diff !== 0 ? diff : a.localeCompare(b)
  })
}

function collectPages(repoRoot, config) {
  const pages = []
  for (const section of config.sections) {
    const entries = []
    if (section.files) {
      for (const relative of section.files) {
        const absolute = path.join(repoRoot, relative)
        if (fs.existsSync(absolute)) entries.push(absolute)
      }
    }
    if (section.dir) {
      const dir = path.join(repoRoot, section.dir)
      const names = orderFiles(listMarkdown(dir), section.order ?? [])
      for (const name of names) entries.push(path.join(dir, name))
    }
    entries.forEach((absolute, index) => {
      const slug = toSlug(absolute)
      const routeSlug = slug.toLowerCase()
      const isRoot = /^(readme|index)$/i.test(slug)
      const route = isRoot && !section.flat
        ? section.route.replace(/\/$/, '') + '/'
        : section.route.replace(/\/$/, '') + '/' + routeSlug + '/'
      pages.push({
        file: absolute,
        slug,
        route,
        sectionId: section.id,
        sectionLabel: section.label,
        navLabel: isRoot
          ? section.label
          : (section.titles?.[routeSlug] ?? readHeading(absolute) ?? slug),
        index,
      })
    })
  }
  return pages
}

function routePrefix(base) {
  return base.endsWith('/') ? base : base + '/'
}

function joinRoute(base, route) {
  return routePrefix(base) + route.replace(/^\//, '')
}

/** 页面正文的 Markdown 地址：/guide/x/ -> /guide/x.md。 */
function markdownRoute(route) {
  return route.replace(/\/$/, '') + '.md'
}

/** 站点绝对地址。llms.txt 里给完整 URL，别让 agent 去猜主机名。 */
function siteOrigin(config) {
  const configured = (config.siteUrl ?? '').replace(/\/$/, '')
  if (configured) return configured
  const repo = (config.repo ?? '').replace(/\.git$/, '').replace(/\/$/, '')
  const match = repo.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)$/)
  return match ? 'https://' + match[1] + '.github.io/' + match[2] : ''
}

/**
 * 供复制/下载的 Markdown：原文一字不动，只在最前面加一行注释说明出处。
 * 注释对渲染不可见，但把版本、页面地址、源文件都留给了接手的 agent。
 */
function markdownDocument({ markdown, version, pageUrl, sourcePath }) {
  const notes = ['页面 ' + pageUrl, '版本 v' + version, '源文件 ' + sourcePath]
  return '<!-- canvasforge-docs: ' + notes.join(' · ') + ' -->\n\n' + markdown.replace(/\s*$/, '\n')
}

/** route -> 绝对地址；origin 为空时退回站内路径。 */
function siteUrl(origin, route) {
  const clean = String(route ?? '').replace(/^\/+/, '')
  if (!origin) return '/' + clean
  return clean ? origin + '/' + clean : origin + '/'
}

/** llms.txt 的一行摘要：剥掉标题、截到第一个句号，别把整段正文塞进索引。 */
function summarize(plain, title) {
  let text = String(plain ?? '').replace(/\s+/g, ' ').trim()
  if (title && text.startsWith(title)) text = text.slice(title.length).trim()
  const sentence = text.match(/^(.{12,150}?)[。！？]/)
  if (sentence) return sentence[1] + '。'
  return text.length > 120 ? text.slice(0, 120) + '…' : text
}

function splitHash(href) {
  const at = href.indexOf('#')
  return at === -1 ? [href, ''] : [href.slice(0, at), href.slice(at)]
}

function stripMd(value) {
  return value.replace(MD_EXT, '')
}

function createLinkResolver({ page, fileMap, repoRoot, config, base }) {
  return (href) => {
    if (!href) return href
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(href)) return href
    const [rawPath, hash] = splitHash(href)
    if (!rawPath) return href
    if (rawPath.startsWith('/')) return joinRoute(base, rawPath) + hash
    const fromDir = path.dirname(page.file)
    const candidates = [path.resolve(fromDir, rawPath)]
    if (!MD_EXT.test(rawPath)) {
      candidates.push(path.resolve(fromDir, rawPath + '.md'))
      candidates.push(path.resolve(fromDir, rawPath, 'README.md'))
      candidates.push(path.resolve(fromDir, rawPath, 'index.md'))
    }
    for (const candidate of candidates) {
      const target = fileMap.get(candidate)
      if (target) return joinRoute(base, target.route) + hash
    }
    const relative = path.relative(repoRoot, candidates[0]).split(path.sep).join('/')
    if (relative.startsWith('..') || !config.repo) return href
    const branch = config.branch ?? 'master'
    return config.repo + '/blob/' + branch + '/' + relative + hash
  }
}

function createImageResolver({ page, repoRoot, config, base }) {
  const assetRoot = path.join(repoRoot, 'docs', 'assets')
  return (src) => {
    if (!src) return src
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src)) return src
    if (src.startsWith('/')) return joinRoute(base, src)
    const absolute = path.resolve(path.dirname(page.file), src)
    const relativeToAssets = path.relative(assetRoot, absolute)
    if (!relativeToAssets.startsWith('..')) {
      return joinRoute(base, 'assets/' + relativeToAssets.split(path.sep).join('/'))
    }
    if (config.repo) {
      const repositoryPath = path.relative(repoRoot, absolute).split(path.sep).join('/')
      if (!repositoryPath.startsWith('..')) {
        return siteRawUrl(config.repo, config.branch ?? 'master', repositoryPath)
      }
    }
    return src
  }
}

function siteRawUrl(repo, branch, relativePath) {
  const trimmed = repo.replace(/\/$/, '').replace(/\.git$/, '')
  if (!trimmed) return relativePath
  return trimmed + '/raw/' + branch + '/' + relativePath
}

function navHtml({ pages, base, currentRoute, homeRoute }) {
  const groups = new Map()
  for (const page of pages) {
    if (!groups.has(page.sectionId)) {
      groups.set(page.sectionId, { label: page.sectionLabel, items: [] })
    }
    groups.get(page.sectionId).items.push(page)
  }
  const parts = []
  parts.push('<a class="cf-nav-home' + (currentRoute === homeRoute ? ' is-active' : '') + '" href="' + joinRoute(base, homeRoute) + '">首页</a>')
  for (const group of groups.values()) {
    const open = group.items.some((item) => item.route === currentRoute) ? ' open' : ''
    parts.push('<details class="cf-nav-group"' + open + '>')
    parts.push('<summary>' + escapeHtml(group.label) + '</summary>')
    parts.push('<ul>')
    for (const item of group.items) {
      const active = item.route === currentRoute ? ' class="is-active"' : ''
      parts.push('<li><a' + active + ' href="' + joinRoute(base, item.route) + '">' + escapeHtml(item.navLabel) + '</a></li>')
    }
    parts.push('</ul></details>')
  }
  return parts.join('\n')
}

function tocHtml(toc) {
  if (!toc || toc.length === 0) return ''
  const items = toc
    .filter((entry) => entry.level <= 3)
    .map((entry) => '<li class="cf-toc-l' + entry.level + '"><a href="#' + entry.id + '">' + escapeHtml(entry.text) + '</a></li>')
  if (items.length === 0) return ''
  return '<div class="cf-toc-inner"><p class="cf-toc-title">本页目录</p><ul>' + items.join('') + '</ul></div>'
}

function layout({ config, base, playgroundHref, body, nav, toc, pageTitle, version, description, breadcrumb, pager, pageClass = '', actions = '', markdownHref = '' }) {
  // 少传这个参数不会报错，只会把顶栏的 Playground 渲染成 href="undefined"——页面级失败没人发现。
  if (!playgroundHref) throw new Error('layout 缺少 playgroundHref')
  const title = pageTitle ? pageTitle + ' · ' + config.title : config.title
  const head = [
    '<!doctype html>',
    '<html lang="' + (config.lang ?? 'zh-CN') + '" data-theme="dark">',
    '<head>',
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    '<title>' + escapeHtml(title) + '</title>',
    '<meta name="description" content="' + escapeHtml(description ?? config.description ?? '') + '" />',
    '<link rel="icon" type="image/png" href="' + joinRoute(base, 'assets/favicon.png') + '" />',
    '<link rel="apple-touch-icon" href="' + joinRoute(base, 'assets/apple-touch-icon.png') + '" />',
    '<link rel="stylesheet" href="' + joinRoute(base, 'assets/site.css') + '?v=' + encodeURIComponent(version) + '" />',
    // 页面自己的 Markdown 原文就在这里，agent 抓页面时能直接发现。
    markdownHref ? '<link rel="alternate" type="text/markdown" href="' + markdownHref + '" title="Markdown 原文" />' : '',
    '<link rel="alternate" type="text/plain" href="' + joinRoute(base, 'llms-full.txt') + '" title="全文 Markdown" />',
    '<script>window.__CF__={base:' + JSON.stringify(routePrefix(base)) + ',version:' + JSON.stringify(version) + '};document.documentElement.dataset.theme=localStorage.getItem("cf-theme")||"dark";</script>',
    '</head>',
    '<body>',
  ]
  const header = [
    '<header class="cf-top">',
    '<button class="cf-burger" type="button" aria-label="打开导航" data-cf-burger><span></span><span></span><span></span></button>',
    '<a class="cf-brand" href="' + joinRoute(base, '') + '"><img class="cf-brand-mark" src="' + joinRoute(base, 'assets/logo.png') + '" alt="" width="26" height="26" />' + '<span class="cf-brand-name">' + escapeHtml(config.title) + '</span></a>',
    '<span class="cf-version" title="包版本">v' + escapeHtml(version) + '</span>',
    '<span class="cf-top-spacer"></span>',
    '<button class="cf-search-btn" type="button" data-cf-search-open><span>搜索文档</span><kbd>/</kbd></button>',
    '<a class="cf-top-link" href="' + playgroundHref + '" target="_blank" rel="noreferrer">Playground</a>',
    config.repo ? '<a class="cf-top-link" href="' + config.repo + '" target="_blank" rel="noreferrer">GitHub</a>' : '',
    '<button class="cf-theme" type="button" data-cf-theme aria-label="切换主题">◐</button>',
    '</header>',
  ]
  const shell = [
    '<div class="cf-shell' + (pageClass ? ' ' + pageClass : '') + '">',
    '<aside class="cf-side" data-cf-side><nav class="cf-nav">' + nav + '</nav></aside>',
    '<div class="cf-scrim" data-cf-scrim hidden></div>',
    '<main class="cf-main">',
    breadcrumb ?? '',
    actions,
    '<article class="cf-article">' + body + '</article>',
    pager ?? '',
    '<footer class="cf-foot">',
    '<p>本站由仓库内容自动生成 · 版本 ' + escapeHtml(version) + '</p>',
    '<p><a href="' + joinRoute(base, 'reference/changelog/') + '">更新日志</a> · <a href="' + joinRoute(base, 'reference/roadmap/') + '">路线图</a> · <a href="' + joinRoute(base, 'llms.txt') + '">llms.txt</a>' + (config.repo ? ' · <a href="' + config.repo + '">源码</a>' : '') + '</p>',
    '</footer>',
    '</main>',
  ]
  if (toc) shell.push('<aside class="cf-toc">' + toc + '</aside>')
  shell.push('</div>')
  const modal = [
    '<div class="cf-modal" data-cf-search hidden>',
    '<div class="cf-modal-panel">',
    '<input class="cf-modal-input" type="search" placeholder="搜索标题与正文…" data-cf-search-input autocomplete="off" />',
    '<div class="cf-modal-results" data-cf-search-results></div>',
    '</div></div>',
    '<script src="' + joinRoute(base, 'assets/site.js') + '?v=' + encodeURIComponent(version) + '" defer></script>',
    '</body></html>',
  ]
  return head.concat(header, shell, modal).join('\n')
}

function breadcrumbHtml({ page, base }) {
  const items = ['<a href="' + joinRoute(base, page.route) + '">' + escapeHtml(page.sectionLabel) + '</a>']
  if (page.slug !== page.sectionLabel && !/^(readme|index)$/i.test(page.slug)) {
    items.push('<span>' + escapeHtml(page.navLabel) + '</span>')
  }
  return '<nav class="cf-crumbs">' + items.join('<i>/</i>') + '</nav>'
}

function pagerHtml({ pages, page, base, sectionId }) {
  const siblings = pages.filter((item) => item.sectionId === sectionId)
  const index = siblings.findIndex((item) => item.route === page.route)
  if (index === -1) return ''
  const prev = siblings[index - 1]
  const next = siblings[index + 1]
  const parts = ['<nav class="cf-pager">']
  parts.push(prev
    ? '<a class="cf-pager-prev" href="' + joinRoute(base, prev.route) + '"><small>上一页</small><span>' + escapeHtml(prev.navLabel) + '</span></a>'
    : '<span></span>')
  parts.push(next
    ? '<a class="cf-pager-next" href="' + joinRoute(base, next.route) + '"><small>下一页</small><span>' + escapeHtml(next.navLabel) + '</span></a>'
    : '<span></span>')
  parts.push('</nav>')
  return parts.join('')
}

function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

function copyDir(from, to) {
  if (!fs.existsSync(from)) return false
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name)
    const target = path.join(to, entry.name)
    if (entry.isDirectory()) copyDir(source, target)
    else fs.copyFileSync(source, target)
  }
  return true
}

function renderPageToFile({ page, pages, fileMap, config, repoRoot, base, playgroundHref, outDir, version, searchIndex, markdownPages }) {
  const markdown = readFileSafe(page.file)
  if (markdown === null) return null
  const resolveLink = createLinkResolver({ page, fileMap, repoRoot, config, base })
  const resolveImage = createImageResolver({ page, repoRoot, config, base })
  const rendered = renderMarkdown(markdown, { resolveLink, resolveImage })
  const pageTitle = titleFromMarkdown(markdown, page.navLabel)
  const nav = navHtml({ pages, base, currentRoute: page.route, homeRoute: '' })
  // 每页在 HTML 旁边落一份 .md，浏览器、curl 和 coding agent 都能直接拿原文。
  const mdRoute = markdownRoute(page.route)
  const mdHref = joinRoute(base, mdRoute)
  const origin = siteOrigin(config)
  const sourcePath = page.sectionId === 'api'
    ? '由 src 的公开导出类型生成'
    : path.relative(repoRoot, page.file)
  const mdDocument = markdownDocument({
    markdown,
    version,
    pageUrl: siteUrl(origin, page.route),
    sourcePath,
  })
  writeFile(path.join(outDir, mdRoute), mdDocument)
  const actions = [
    '<div class="cf-page-actions">',
    '<button class="cf-md-btn" type="button" data-cf-copy-md="' + mdHref + '" data-cf-copy-md-title="' + escapeHtml(pageTitle) + '">',
    '<span class="cf-md-btn-label">复制 Markdown</span></button>',
    '<a class="cf-md-link" href="' + mdHref + '" target="_blank" rel="noreferrer">原文 .md</a>',
    '</div>',
  ].join('')
  const html = layout({
    config,
    base,
    playgroundHref,
    body: rendered.html,
    nav,
    toc: tocHtml(rendered.toc),
    pageTitle,
    version,
    description: rendered.plain.slice(0, 160),
    breadcrumb: breadcrumbHtml({ page, base }),
    pager: pagerHtml({ pages, page, base, sectionId: page.sectionId }),
    actions,
    markdownHref: mdHref,
  })
  writeFile(path.join(outDir, page.route, 'index.html'), html)
  searchIndex.push({
    u: joinRoute(base, page.route),
    t: pageTitle,
    s: page.sectionLabel,
    x: rendered.plain.slice(0, 2600),
  })
  markdownPages.push({
    title: pageTitle,
    section: page.sectionLabel,
    url: siteUrl(origin, page.route),
    mdUrl: siteUrl(origin, mdRoute),
    summary: summarize(rendered.plain, pageTitle),
    markdown: mdDocument,
  })
  return { pageTitle, markdown, rendered }
}

function homeHtml({ config, base, playgroundHref, version, introHtml, sections, pages }) {
  const cards = sections.map((section) => {
    const items = pages.filter((page) => page.sectionId === section.id)
    const links = items.slice(0, 6)
      .map((page) => '<li><a href="' + joinRoute(base, page.route) + '">' + escapeHtml(page.navLabel) + '</a></li>')
      .join('')
    return [
      '<section class="cf-card">',
      '<h3>' + escapeHtml(section.label) + '</h3>',
      '<p>' + escapeHtml(section.description ?? '') + '</p>',
      '<ul>' + links + '</ul>',
      '</section>',
    ].join('')
  }).join('')
  const nav = navHtml({ pages, base, currentRoute: '', homeRoute: '' })
  const body = [
    '<div class="cf-hero">',
    '<img class="cf-hero-logo" src="' + joinRoute(base, 'assets/logo.png') + '" alt="' + escapeHtml(config.title) + '" width="72" height="72" />',
    '<p class="cf-hero-eyebrow">' + escapeHtml(config.eyebrow ?? '') + '</p>',
    '<h1>' + escapeHtml(config.title) + '</h1>',
    '<p class="cf-hero-lead">' + escapeHtml(config.description ?? '') + '</p>',
    '<div class="cf-hero-actions">',
    '<a class="cf-btn cf-btn-primary" href="' + joinRoute(base, 'guide/getting-started/') + '">快速开始</a>',
    '<a class="cf-btn" href="' + joinRoute(base, 'api/') + '">API 参考</a>',
    '<a class="cf-btn" href="' + playgroundHref + '" target="_blank" rel="noreferrer">打开 Playground</a>',
    '</div>',
    '<p class="cf-hero-agent">给 Coding Agent 取料：<a href="' + joinRoute(base, 'llms.txt') + '">llms.txt</a> 索引 · <a href="' + joinRoute(base, 'llms-full.txt') + '">llms-full.txt</a> 全文 · 每页正文都有同名 <code>.md</code></p>',
    '</div>',
    '<article class="cf-article cf-home-article">' + introHtml + '</article>',
    '<div class="cf-cards">' + cards + '</div>',
  ].join('')
  return layout({
    config,
    base,
    playgroundHref,
    body,
    nav,
    toc: '',
    pageTitle: '',
    version,
    description: config.description,
    breadcrumb: '',
    pager: '',
    pageClass: 'cf-home',
  })
}

/**
 * llms.txt：给 agent 的目录。只列页面标题、Markdown 地址和一句摘要，
 * 先看索引再决定抓哪几页，比一次吞掉全文省 token。
 */
function llmsTxt({ config, version, markdownPages }) {
  const origin = siteOrigin(config)
  const grouped = new Map()
  for (const entry of markdownPages) {
    if (!grouped.has(entry.section)) grouped.set(entry.section, [])
    grouped.get(entry.section).push(entry)
  }
  const lines = [
    '# ' + config.title,
    '',
    '> ' + (config.description ?? '').replace(/\s+/g, ' ').trim(),
    '',
    '- 版本：v' + version,
    '- 站点：' + siteUrl(origin, ''),
    '- 全文（所有页面拼成一份）：' + siteUrl(origin, 'llms-full.txt'),
    '- 单页 Markdown：把页面地址末尾的斜杠换成 ".md"，例如 ' + (markdownPages[1] ?? markdownPages[0])?.mdUrl,
    '- 生成方式：CI 从仓库内容生成，随版本发布同步更新。',
    '',
  ]
  for (const [section, entries] of grouped) {
    lines.push('## ' + section, '')
    for (const entry of entries) {
      lines.push('- [' + entry.title + '](' + entry.mdUrl + ')' + (entry.summary ? '：' + entry.summary : ''))
    }
    lines.push('')
  }
  return lines.join('\n')
}

/** llms-full.txt：整站 Markdown 拼接，一份文件喂满上下文。 */
function llmsFullTxt({ config, version, markdownPages }) {
  const header = [
    '# ' + config.title + ' · 全文 Markdown',
    '',
    '> ' + (config.description ?? '').replace(/\s+/g, ' ').trim(),
    '',
    '版本 v' + version + ' · 共 ' + markdownPages.length + ' 页 · 由仓库 CI 生成，随版本发布同步更新。',
    '',
  ].join('\n')
  const body = markdownPages
    .map((entry) => '<!-- 页面：' + entry.url + ' -->\n\n' + entry.markdown.replace(/\s*$/, '\n'))
    .join('\n---\n\n')
  return header + '\n' + body
}

export async function buildSite(options) {
  const {
    repoRoot,
    outDir,
    base = '/',
    version = '0.0.0',
    config = loadConfig(repoRoot),
    apiDir = path.join(repoRoot, '.docs-cache', 'api'),
    // 版本快照页不复制 Playground（wasm 产物 18MB/份），链接指回当前版本的那一份。
    playgroundBase = base,
    copyPlayground = true,
  } = options

  const playgroundHref = joinRoute(playgroundBase, 'playground/') + '?runtime=wasm'

  const pages = collectPages(repoRoot, config)
  const apiFiles = fs.existsSync(apiDir) ? listMarkdown(apiDir) : []
  // 早期版本会同时产出 index.md 与 api-index.md，只保留带前缀的那份。
  const apiPages = apiFiles.includes('api-index.md')
    ? apiFiles.filter((name) => name !== 'index.md')
    : apiFiles

  const fileMap = new Map()
  for (const page of pages) fileMap.set(page.file, page)
  for (const name of apiPages) {
    const absolute = path.join(apiDir, name)
    const slug = toSlug(absolute)
    const isApiIndex = slug === 'api-index' || slug === 'index'
    const route = isApiIndex ? 'api/' : 'api/' + slug + '/'
    const page = {
      file: absolute,
      slug,
      route,
      sectionId: 'api',
      sectionLabel: 'API 参考',
      navLabel: isApiIndex ? '总览' : (readHeading(absolute) ?? slug),
      index: 0,
    }
    pages.push(page)
    fileMap.set(absolute, page)
  }

  const sectionOrder = new Map(config.sections.map((section, index) => [section.id, index]))
  pages.sort((left, right) => {
    const a = sectionOrder.get(left.sectionId) ?? 999
    const b = sectionOrder.get(right.sectionId) ?? 999
    if (a !== b) return a - b
    return left.index - right.index
  })

  fs.mkdirSync(outDir, { recursive: true })
  writeFile(path.join(outDir, '.nojekyll'), '')
  writeFile(path.join(outDir, 'versions.json'), JSON.stringify({ current: version, versions: [version] }, null, 2))

  copyDir(path.join(repoRoot, 'docs', 'assets'), path.join(outDir, 'assets'))
  copyDir(path.join(repoRoot, 'scripts', 'docs', 'assets'), path.join(outDir, 'assets'))

  // 文档正文里常用 docs/api/<slug>.md 引用 API 页，建立别名让链接落到站内路由。
  const apiAliasDir = path.join(repoRoot, 'docs', 'api')
  for (const [, page] of fileMap) {
    if (page.sectionId !== 'api') continue
    fileMap.set(path.join(apiAliasDir, path.basename(page.file)), page)
  }
  const apiIndexPage = pages.find((page) => page.sectionId === 'api' && page.route === 'api/')
  if (apiIndexPage) {
    fileMap.set(path.join(apiAliasDir, 'index.md'), apiIndexPage)
    fileMap.set(path.join(apiAliasDir, 'api-index.md'), apiIndexPage)
  }

  const searchIndex = []
  const markdownPages = []
  for (const page of pages) {
    renderPageToFile({ page, pages, fileMap, config, repoRoot, base, playgroundHref, outDir, version, searchIndex, markdownPages })
  }

  const guideIndex = pages.find((page) => page.sectionId === 'guide' && /^(index|readme)$/i.test(page.slug))
  if (guideIndex) {
    const markdown = readFileSafe(guideIndex.file) ?? ''
    const rendered = renderMarkdown(markdown, {
      resolveLink: createLinkResolver({ page: guideIndex, fileMap, repoRoot, config, base }),
      resolveImage: createImageResolver({ page: guideIndex, repoRoot, config, base }),
    })
    writeFile(path.join(outDir, 'index.html'), homeHtml({
      config,
      base,
      playgroundHref,
      version,
      introHtml: rendered.html,
      sections: config.sections,
      pages,
    }))
  }

  const playgroundDir = path.join(repoRoot, 'playground', 'dist')
  if (copyPlayground && fs.existsSync(playgroundDir)) {
    copyDir(playgroundDir, path.join(outDir, 'playground'))
  }

  writeFile(path.join(outDir, 'search-index.json'), JSON.stringify(searchIndex))

  // 给 coding agent 的两个入口：目录和全文。放在站点根，任何静态托管都能直接取。
  writeFile(path.join(outDir, 'llms.txt'), llmsTxt({ config, version, markdownPages }))
  writeFile(path.join(outDir, 'llms-full.txt'), llmsFullTxt({ config, version, markdownPages }))

  return { pages: pages.length, outDir, base, version, markdownPages: markdownPages.length }
}
