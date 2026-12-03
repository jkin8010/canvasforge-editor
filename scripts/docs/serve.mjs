import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../..')
const root = path.resolve(repoRoot, process.env.DOCS_OUT ?? 'docs-dist')
const base = (process.env.DOCS_BASE ?? '/canvasforge-editor/').replace(/\/$/, '')
const port = Number(process.env.DOCS_PORT ?? 4174)

const TYPES = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
}))

function resolveFile(urlPath) {
  let pathname = decodeURIComponent(urlPath.split('?')[0].split('#')[0])
  if (base && pathname.startsWith(base)) pathname = pathname.slice(base.length)
  if (!pathname.startsWith('/')) pathname = '/' + pathname
  const target = path.join(root, pathname)
  if (!target.startsWith(root)) return null
  const stat = fs.existsSync(target) ? fs.statSync(target) : null
  if (stat?.isDirectory()) return path.join(target, 'index.html')
  if (stat?.isFile()) return target
  const withIndex = path.join(target, 'index.html')
  return fs.existsSync(withIndex) ? withIndex : null
}

const server = http.createServer((req, res) => {
  const file = resolveFile(req.url ?? '/')
  if (!file || !fs.existsSync(file)) {
    const fallback = path.join(root, 'index.html')
    if (fs.existsSync(fallback) && !path.extname(req.url ?? '')) {
      res.writeHead(200, { 'content-type': TYPES.get('.html') })
      res.end(fs.readFileSync(fallback))
      return
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('404 ' + (req.url ?? ''))
    return
  }
  const type = TYPES.get(path.extname(file).toLowerCase()) ?? 'application/octet-stream'
  res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' })
  res.end(fs.readFileSync(file))
})

server.listen(port, '127.0.0.1', () => {
  console.log('[docs] 本地预览 http://127.0.0.1:' + port + (base || '') + '/')
})
