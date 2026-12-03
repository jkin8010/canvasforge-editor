/**
 * Minimal GitHub-flavoured Markdown renderer for the docs site.
 *
 * The docs pipeline must run on the dependencies that are already installed:
 * CI uses pnpm install --frozen-lockfile, so pulling in marked/markdown-it is
 * not an option. This module covers what the repository actually writes:
 * headings, fenced code, inline code, bold/italic/strike, links, images,
 * pipe tables, nested lists, blockquotes (incl. GitHub alerts), horizontal
 * rules and a small whitelist of inline HTML tags.
 */

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch])
}

export function slugify(text) {
  const slug = String(text)
    .toLowerCase()
    .replace(/\u0000-\u001f/g, '')
    .replace(/[\x60*_~[\]()]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-')
  return slug || 'section'
}

function uniqueId(base, used) {
  let id = base
  let n = 2
  while (used.has(id)) {
    id = base + '-' + n
    n += 1
  }
  used.add(id)
  return id
}

const RAW_TAG = /<(\/?)(br|kbd|sub|sup|small|mark|wbr)\b[^>]*>/gi
const ALERT_LABELS = {
  NOTE: { label: '说明', icon: 'i' },
  TIP: { label: '提示', icon: '＊' },
  IMPORTANT: { label: '重要', icon: '!' },
  WARNING: { label: '注意', icon: '△' },
  CAUTION: { label: '警告', icon: '✕' },
}

function splitTableRow(line) {
  const row = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  const cells = []
  let current = ''
  for (let i = 0; i < row.length; i += 1) {
    const ch = row[i]
    if (ch === '\\' && row[i + 1] === '|') {
      current += '|'
      i += 1
      continue
    }
    if (ch === '|') {
      cells.push(current)
      current = ''
      continue
    }
    current += ch
  }
  cells.push(current)
  return cells.map((cell) => cell.trim())
}

function isTableSeparator(line) {
  if (!line.includes('-')) return false
  const cells = splitTableRow(line)
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell.replace(/\s/g, '')))
}

function alignmentFor(cell) {
  const trimmed = cell.replace(/\s/g, '')
  const left = trimmed.startsWith(':')
  const right = trimmed.endsWith(':')
  if (left && right) return 'center'
  if (right) return 'right'
  if (left) return 'left'
  return ''
}

function isBlockStart(line) {
  return (
    /^\s{0,3}#{1,6}\s/.test(line) ||
    /^\s{0,3}(?:[-*_])(?:\s*\1){2,}\s*$/.test(line) ||
    /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line) ||
    /^\s{0,3}>/.test(line) ||
    /^\s*(?:[-*+]|\d{1,9}[.)])\s+/.test(line) ||
    /^\s*(?:\x60{3,}|~{3,})/.test(line) ||
    /^\s*<[a-zA-Z!/]/.test(line)
  )
}

function createInlineRenderer(ctx) {
  return function inline(text) {
    const codes = []
    const raws = []

    let out = String(text).replace(/(\x60+)([\s\S]*?)\1/g, (match, _ticks, body) => {
      const index = codes.length
      codes.push(escapeHtml(String(body).trim()))
      return '\u0001' + index + '\u0001'
    })

    out = out.replace(RAW_TAG, (match) => {
      const index = raws.length
      raws.push(match)
      return '\u0002' + index + '\u0002'
    })

    out = escapeHtml(out)

    out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (match, alt, src, title) => {
      const resolved = ctx.resolveImage ? ctx.resolveImage(src) : src
      const titleAttr = title ? ' title="' + title + '"' : ''
      return '<img src="' + resolved + '" alt="' + alt + '"' + titleAttr + ' loading="lazy" decoding="async">'
    })

    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (match, label, href, title) => {
      const resolved = ctx.resolveLink ? ctx.resolveLink(href) : href
      const titleAttr = title ? ' title="' + title + '"' : ''
      const external = /^[a-z]+:\/\//i.test(resolved) && !resolved.startsWith(ctx.siteOrigin || 'https://example.invalid/')
      const rel = external ? ' target="_blank" rel="noreferrer noopener"' : ''
      return '<a href="' + resolved + '"' + titleAttr + rel + '>' + label + '</a>'
    })

    out = out.replace(/&lt;(https?:\/\/[^\s&<]+)&gt;/g, (match, url) => {
      return '<a href="' + url + '" target="_blank" rel="noreferrer noopener">' + url + '</a>'
    })

    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    out = out.replace(/(^|[\s(（、，])\*([^*\s][^*]*?)\*(?=[\s).,;:!?，。、）]|$)/g, '$1<em>$2</em>')
    out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>')

    out = out.replace(/\u0001(\d+)\u0001/g, (match, index) => '<code>' + codes[Number(index)] + '</code>')
    out = out.replace(/\u0002(\d+)\u0002/g, (match, index) => raws[Number(index)])
    return out
  }
}

function renderList(items, ctx, ordered, start) {
  const tag = ordered ? 'ol' : 'ul'
  const startAttr = ordered && start !== 1 ? ' start="' + start + '"' : ''
  const body = items
    .map((item) => {
      let html = renderBlocks(item.lines, ctx).trim()
      const loose = (html.match(/<p>/g) || []).length > 1
      if (!loose) {
        html = html.replace(/^<p>([\s\S]*?)<\/p>/, '$1')
      }
      return '<li>' + html + '</li>'
    })
    .join('\n')
  return '<' + tag + startAttr + '>\n' + body + '\n</' + tag + '>'
}

function renderBlocks(lines, ctx) {
  const inline = ctx.inline
  const out = []
  let i = 0

  const stash = (line) => line

  while (i < lines.length) {
    const line = stash(lines[i])

    if (/^\s*$/.test(line)) {
      i += 1
      continue
    }

    const fence = line.match(/^\s*(\x60{3,}|~{3,})\s*([\w+#.-]*)\s*$/)
    if (fence) {
      const marker = fence[1][0]
      const length = fence[1].length
      const lang = fence[2]
      const buffer = []
      i += 1
      while (i < lines.length) {
        const closing = lines[i].match(/^\s*(\x60{3,}|~{3,})\s*$/)
        if (closing && closing[1][0] === marker && closing[1].length >= length) {
          i += 1
          break
        }
        buffer.push(lines[i])
        i += 1
      }
      const langClass = lang ? ' class="language-' + escapeHtml(lang.toLowerCase()) + '"' : ''
      const langLabel = lang ? '<span class="cf-code-lang">' + escapeHtml(lang) + '</span>' : ''
      out.push(
        '<div class="cf-code">' +
          langLabel +
          '<button type="button" class="cf-copy" data-copy aria-label="复制代码">复制</button>' +
          '<pre><code' + langClass + '>' + escapeHtml(buffer.join('\n')) + '</code></pre>' +
          '</div>',
      )
      continue
    }

    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/)
    if (heading) {
      const level = Math.min(6, heading[1].length + (ctx.headingOffset || 0))
      const text = heading[2]
      const plain = text.replace(/[\x60*_~]/g, '')
      const id = uniqueId(slugify(plain), ctx.usedIds)
      ctx.toc.push({ level, id, text: plain })
      out.push(
        '<h' + level + ' id="' + id + '">' + inline(text) +
          '<a class="cf-anchor" href="#' + id + '" aria-hidden="true" tabindex="-1">#</a></h' + level + '>',
      )
      i += 1
      continue
    }

    if (/^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push('<hr>')
      i += 1
      continue
    }

    if (/^\s{0,3}>/.test(line)) {
      const buffer = []
      while (i < lines.length && (/^\s{0,3}>/.test(lines[i]) || /^\s*$/.test(lines[i]))) {
        if (/^\s*$/.test(lines[i]) && !/^\s{0,3}>/.test(lines[i + 1] || '')) break
        buffer.push(lines[i].replace(/^\s{0,3}>\s?/, ''))
        i += 1
      }
      const alert = buffer[0] && buffer[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/)
      if (alert) {
        const label = ALERT_LABELS[alert[1]]
        const rest = alert[2] ? [alert[2]].concat(buffer.slice(1)) : buffer.slice(1)
        out.push(
          '<div class="cf-alert cf-alert-' + alert[1].toLowerCase() + '">' +
            '<p class="cf-alert-title">' + label.label + '</p>' +
            renderBlocks(rest, ctx) +
            '</div>',
        )
      } else {
        out.push('<blockquote>' + renderBlocks(buffer, ctx) + '</blockquote>')
      }
      continue
    }

    if (line.includes('|') && isTableSeparator(lines[i + 1] || '')) {
      const header = splitTableRow(line)
      const aligns = splitTableRow(lines[i + 1]).map(alignmentFor)
      i += 2
      const rows = []
      while (i < lines.length && lines[i].includes('|') && !/^\s*$/.test(lines[i])) {
        rows.push(splitTableRow(lines[i]))
        i += 1
      }
      const cell = (tagName, text, index) => {
        const align = aligns[index] ? ' style="text-align:' + aligns[index] + '"' : ''
        return '<' + tagName + align + '>' + inline(text || '') + '</' + tagName + '>'
      }
      const thead = '<thead><tr>' + header.map((text, index) => cell('th', text, index)).join('') + '</tr></thead>'
      const tbody = rows.length
        ? '<tbody>' + rows.map((row) => '<tr>' + header.map((_h, index) => cell('td', row[index], index)).join('') + '</tr>').join('') + '</tbody>'
        : ''
      out.push('<div class="cf-table"><table>' + thead + tbody + '</table></div>')
      continue
    }

    const listItem = line.match(/^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/)
    if (listItem) {
      const baseIndent = listItem[1].length
      const ordered = /\d/.test(listItem[2])
      const startNumber = ordered ? Number.parseInt(listItem[2], 10) : 1
      const items = []
      while (i < lines.length) {
        const current = lines[i]
        const marker = current.match(/^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/)
        if (!marker || marker[1].length !== baseIndent) {
          if (/^\s*$/.test(current)) {
            let lookahead = i + 1
            while (lookahead < lines.length && /^\s*$/.test(lines[lookahead])) lookahead += 1
            const next = lines[lookahead]
            const nextMarker = next ? next.match(/^(\s*)([-*+]|\d{1,9}[.)])\s+/) : null
            const nextIndented = next ? next.match(/^(\s+)\S/) : null
            if (nextMarker && nextMarker[1].length === baseIndent && /\d/.test(nextMarker[2]) === ordered) {
              i = lookahead
              continue
            }
            if (nextIndented && nextIndented[1].length > baseIndent) {
              items[items.length - 1].lines.push('')
              i += 1
              continue
            }
            break
          }
          const indent = current.match(/^(\s*)/)[1].length
          if (indent > baseIndent) {
            items[items.length - 1].lines.push(current.slice(Math.min(indent, baseIndent + 2)))
            i += 1
            continue
          }
          break
        }
        if (/\d/.test(marker[2]) !== ordered) break
        items.push({ lines: [marker[3]] })
        i += 1
        while (i < lines.length) {
          const follow = lines[i]
          if (/^\s*$/.test(follow)) break
          const followMarker = follow.match(/^(\s*)([-*+]|\d{1,9}[.)])\s+/)
          if (followMarker && followMarker[1].length <= baseIndent) break
          const indent = follow.match(/^(\s*)/)[1].length
          if (indent > baseIndent) {
            items[items.length - 1].lines.push(follow.slice(Math.min(indent, baseIndent + 2)))
            i += 1
            continue
          }
          items[items.length - 1].lines.push(follow)
          i += 1
        }
      }
      out.push(renderList(items, ctx, ordered, startNumber))
      continue
    }

    const buffer = [line]
    i += 1
    while (i < lines.length && !/^\s*$/.test(lines[i]) && !isBlockStart(lines[i])) {
      buffer.push(lines[i])
      i += 1
    }
    out.push('<p>' + inline(buffer.join('\n')).replace(/\n/g, ' ') + '</p>')
  }

  return out.join('\n')
}

export function renderMarkdown(markdown, options = {}) {
  const usedIds = new Set()
  const toc = []
  const ctx = {
    resolveLink: options.resolveLink,
    resolveImage: options.resolveImage,
    siteOrigin: options.siteOrigin,
    headingOffset: options.headingOffset || 0,
    usedIds,
    toc,
    inline: null,
  }
  ctx.inline = createInlineRenderer(ctx)

  const source = String(markdown || '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ')
  const html = renderBlocks(source.split('\n'), ctx)
  const plain = html
    .replace(/<button[^>]*>[\s\S]*?<\/button>/g, ' ')
    .replace(/<span class="cf-code-lang"[^>]*>[\s\S]*?<\/span>/g, ' ')
    .replace(/<a class="cf-anchor"[^>]*>[\s\S]*?<\/a>/g, ' ')
    .replace(/<pre[\s\S]*?<\/pre>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z]+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  return { html, toc, plain, codes: (html.match(/class="language-/g) || []).length }
}

export function firstHeading(markdown) {
  const match = String(markdown || '').match(/^\s{0,3}#\s+(.+?)\s*#*\s*$/m)
  return match ? match[1].replace(/[\x60*_~]/g, '').trim() : null
}
