import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { extractApi } from './extract-api.mjs'
import { buildSite, loadConfig } from './build-site.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../..')
const args = new Set(process.argv.slice(2))

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const pkg = readJson(path.join(repoRoot, 'package.json'))

const outDir = path.resolve(repoRoot, process.env.DOCS_OUT ?? 'docs-dist')
const base = process.env.DOCS_BASE ?? '/canvasforge-editor/'
const version = process.env.DOCS_VERSION ?? pkg.version
const snapshot = process.env.DOCS_SNAPSHOT_VERSION ?? ''
const withPlayground = args.has('--with-playground') || process.env.DOCS_PLAYGROUND === '1'
const apiDir = path.join(repoRoot, '.docs-cache', 'api')

const log = (message) => console.log('[docs] ' + message)

function buildPlayground(playgroundBase) {
  log('构建 Playground，base = ' + playgroundBase)
  const result = spawnSync(
    'pnpm',
    ['exec', 'vite', 'build', '--config', 'playground/vite.config.ts', '--base', playgroundBase],
    { cwd: repoRoot, stdio: 'inherit', env: { ...process.env } },
  )
  if (result.status !== 0) {
    throw new Error('Playground 构建失败，退出码 ' + String(result.status))
  }
}

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

if (withPlayground) {
  buildPlayground(base.endsWith('/') ? base + 'playground/' : base + '/playground/')
}

fs.rmSync(apiDir, { recursive: true, force: true })
log('抽取 API 参考 → ' + path.relative(repoRoot, apiDir))
const api = await extractApi({ repoRoot, outDir: apiDir })
log('API 页 ' + api.pages.length + ' 个')

const config = loadConfig(repoRoot)
const result = await buildSite({ repoRoot, outDir, base, version, config, apiDir })
log('站点 ' + result.pages + ' 页 → ' + path.relative(repoRoot, outDir) + '（base ' + base + '）')

const versions = [version]
if (snapshot) {
  const snapshotDir = path.join(outDir, 'v' + snapshot)
  const snapshotBase = (base.endsWith('/') ? base : base + '/') + 'v' + snapshot + '/'
  log('生成版本快照 ' + snapshot + ' → v' + snapshot)
  await buildSite({
    repoRoot,
    outDir: snapshotDir,
    base: snapshotBase,
    playgroundBase: base,
    copyPlayground: false,
    version: snapshot,
    config,
    apiDir,
  })
  versions.unshift(snapshot)
}

fs.writeFileSync(
  path.join(outDir, 'versions.json'),
  JSON.stringify({ current: version, versions: Array.from(new Set(versions)) }, null, 2),
)

log('完成：' + path.relative(repoRoot, outDir))
