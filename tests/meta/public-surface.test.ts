/**
 * 公开面结构护栏。
 *
 * 这些断言不测运行时行为，只钉住「这个仓库作为公开产物」必须成立的结构事实：
 * 一旦有人误改包名/版本、把 issue 模板链接指错仓、把内部版本号写回模板、
 * 或引入 workspace/link 依赖，这里会先红。
 *
 * 背景：baseline 首推前的人工复核在 `.github/ISSUE_TEMPLATE/` 里发现过
 * 「安全公告链接指向不存在的仓」和「版本占位符残留内部已发布版本号」两处缺陷，
 * 以及 `src/react/fonts/` 注释里对内部宿主页面结构的引用。前两类在此固化为断言。
 */
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

import { describe, expect, it } from 'vitest'

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

interface PackageManifest {
  name: string
  version: string
  license: string
  repository: { url: string }
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
}

const manifest = JSON.parse(read('package.json')) as PackageManifest

/** `https://github.com/<owner>/<repo>.git` → `<owner>/<repo>` */
function repoSlug(url: string): string {
  const match = /github\.com[:/]+([^/]+)\/([^/]+?)(?:\.git)?$/.exec(url.trim())
  if (!match) throw new Error(`repository.url 不是 GitHub 地址：${url}`)
  return `${match[1]}/${match[2]}`
}

describe('published package identity', () => {
  it('keeps the OSS package name and a 0.x alpha version', () => {
    expect(manifest.name).toBe('@jkin8010/canvasforge-editor')
    // 版本会随迭代前进，这里只钉住"公开 alpha 线、未到 1.0"的形态。
    expect(manifest.version).toMatch(/^0\.\d+\.\d+-alpha$/)
    expect(manifest.license).toBe('Apache-2.0')
  })

  it('declares no internal or local resolution specifiers', () => {
    const specifiers = Object.values({
      ...(manifest.dependencies ?? {}),
      ...(manifest.devDependencies ?? {}),
      ...(manifest.peerDependencies ?? {}),
    })
    for (const specifier of specifiers) {
      // 公共仓不得通过 workspace/link/file 依赖内部仓。
      expect(specifier).not.toMatch(/^(workspace:|link:|file:|git\+ssh:|git@)/)
    }
  })

  it('ships a lockfile with no local or source-hosted resolutions', () => {
    const lockfile = read('pnpm-lock.yaml')
    // 公共仓不得通过 workspace/link/file 依赖内部仓，也不得从源码宿主直连拉包。
    expect(lockfile).not.toMatch(/\blink:\.\.?\//)
    expect(lockfile).not.toMatch(/\b(?:git\+ssh|git\+https|ssh):\/\//)
    // 若将来出现 tarball 解析，必须全部来自公开 npm registry。
    for (const match of lockfile.matchAll(/tarball:\s*"?https?:\/\/([^/"']+)/g)) {
      expect(match[1]).toBe('registry.npmjs.org')
    }
  })
})

describe('repository-facing files stay consistent', () => {
  it('points the security advisory link at this repository', () => {
    const slug = repoSlug(manifest.repository.url)
    const config = read('.github/ISSUE_TEMPLATE/config.yml')
    const urls = [...config.matchAll(/url:\s*(\S+)/g)].map((match) => match[1]!)
    expect(urls.length).toBeGreaterThan(0)
    for (const url of urls) {
      // 仓库内链接必须落在本仓 slug 下；指到别的仓名说明模板被复制后没改。
      expect(url.startsWith(`https://github.com/${slug}/`)).toBe(true)
    }
  })

  it('uses the current package version in the issue template placeholder', () => {
    const template = read('.github/ISSUE_TEMPLATE/bug_report.yml')
    const placeholder = /placeholder:\s*"([^"]+)"\s*$/m.exec(template)?.[1] ?? ''
    const version = placeholder.split('/')[0]?.trim()
    expect(version).toBe(manifest.version)
  })

  it('ships an Apache-2.0 LICENSE and a third-party NOTICE', () => {
    const license = read('LICENSE')
    expect(license).toContain('Apache License')
    expect(license).toContain('Version 2.0')
    const notice = read('NOTICE')
    expect(notice).toContain('Apache License, Version 2.0')
    // NOTICE 必须逐项列出随包分发的运行时依赖，否则归属义务无从核对。
    for (const dependency of Object.keys(manifest.dependencies ?? {})) {
      expect(notice).toContain(dependency)
    }
  })
})

describe('public boundary scanner wiring', () => {
  interface PublicCheckConfig {
    version: number
    exclude: string[]
    denyTermsB64: string[]
    denyPatterns: Array<{ label: string; pattern: string }>
    allow?: unknown[]
  }
  const config = JSON.parse(read('publiccheck.config.json')) as PublicCheckConfig

  it('fails closed: required keys exist and no deny term decodes to empty', () => {
    expect(config.version).toBeGreaterThan(0)
    expect(Array.isArray(config.exclude)).toBe(true)
    expect(config.denyTermsB64.length).toBeGreaterThan(0)
    for (const entry of config.denyTermsB64) {
      expect(Buffer.from(entry, 'base64').toString('utf8').trim().length).toBeGreaterThan(0)
    }
  })

  it('keeps the secret-shaped patterns that the scan depends on', () => {
    const labels = config.denyPatterns.map((entry) => entry.label)
    for (const required of ['abs-home-path', 'private-ip', 'openai-key', 'github-token', 'private-key']) {
      expect(labels).toContain(required)
    }
  })

  it('excludes build output and installed dependencies from the scan', () => {
    for (const required of ['node_modules/', 'dist/', '.git/']) {
      expect(config.exclude).toContain(required)
    }
  })
})

describe('CI workflow ordering', () => {
  const workflow = read('.github/workflows/ci.yml')

  it('rebuilds the Rust/WASM processor before running the test suite', () => {
    // 处理器测试直接 import 生成产物（gitignored）。顺序反了 ⇒ 干净 checkout 上测试必红。
    // 只看 `run:` 行，避免注释里提到命令时误判顺序。
    const wasmIndex = workflow.search(/run:\s*pnpm wasm:build/)
    const testIndex = workflow.search(/run:\s*pnpm test\b/)
    expect(wasmIndex).toBeGreaterThan(-1)
    expect(testIndex).toBeGreaterThan(-1)
    expect(wasmIndex).toBeLessThan(testIndex)
  })

  it('never runs the test suite without asserting the artifacts exist first', () => {
    expect(workflow).toContain('missing artifact')
  })
})

describe('tracked tree excludes internal working areas', () => {
  const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean)

  it('never tracks internal collaboration or planning directories', () => {
    const forbidden = [/^\.aoci\//, /^\.claude\//, /^\.harness-handoff\//, /^TASKS\//, /^aoci/, /^docs\/00-project\//, /^docs\/project-history\//, /^docs\/01-product-research\//]
    const offenders = tracked.filter((path) => forbidden.some((pattern) => pattern.test(path)))
    expect(offenders).toEqual([])
  })

  it('never tracks build output or installed dependencies', () => {
    const offenders = tracked.filter((path) => /^(node_modules|dist)\//.test(path) || path.endsWith('.wasm.map'))
    expect(offenders).toEqual([])
  })
})