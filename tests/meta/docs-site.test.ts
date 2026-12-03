/**
 * 文档站守卫：站点由 `scripts/docs` 生成、由 `docs.yml` 推送到 `gh-pages`。
 *
 * 配置里写错一个目录名不会让构建失败，只会静默少几页；版本快照与 Playground 的链路
 * 一旦断掉，用户看到的是 404 而不是构建报错。这些断言把结构与发布链路钉住。
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
const CONFIG = JSON.parse(readFileSync(resolve(ROOT, 'docs-site.config.json'), 'utf8')) as {
  repo: string
  siteUrl?: string
  sections: { id: string; dir?: string; files?: string[] }[]
}
const BUILD = readFileSync(resolve(ROOT, 'scripts/docs/build-site.mjs'), 'utf8')
const SITE_JS = readFileSync(resolve(ROOT, 'scripts/docs/assets/site.js'), 'utf8')
const SERVE = readFileSync(resolve(ROOT, 'scripts/docs/serve.mjs'), 'utf8')
const WORKFLOW = readFileSync(resolve(ROOT, '.github/workflows/docs.yml'), 'utf8')
const PUBLISH = readFileSync(resolve(ROOT, 'scripts/docs/publish-gh-pages.sh'), 'utf8')
const PACKAGE = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as {
  version: string
  scripts: Record<string, string>
}

describe('docs site', () => {
  it('points every configured section at files that exist', () => {
    for (const section of CONFIG.sections) {
      if (section.dir) {
        expect(existsSync(resolve(ROOT, section.dir)), section.id + ' dir ' + section.dir).toBe(true)
      }
      for (const file of section.files ?? []) {
        expect(existsSync(resolve(ROOT, file)), section.id + ' file ' + file).toBe(true)
      }
    }
  })

  it('ships the playground with the site so its wasm assets resolve', () => {
    expect(PACKAGE.scripts['docs:playground']).toContain('--with-playground')
    expect(PACKAGE.scripts['docs:build']).toContain('scripts/docs/build.mjs')
  })

  it('hands every page to coding agents as markdown', () => {
    // 每页写一份同名 .md、页面里给出复制按钮与 alternate 链接、站点根给出 llms.txt 索引。
    expect(BUILD).toContain('markdownRoute(page.route)')
    expect(BUILD).toContain("path.join(outDir, mdRoute)")
    expect(BUILD).toContain('data-cf-copy-md')
    expect(BUILD).toContain('type="text/markdown"')
    expect(BUILD).toContain("'llms.txt'")
    expect(BUILD).toContain("'llms-full.txt'")
    expect(SITE_JS).toContain('data-cf-copy-md')
    // 本地预览也要把 .md 当文本发，否则浏览器会当附件下载。
    expect(SERVE).toContain("'.md': 'text/markdown; charset=utf-8'")
    // llms.txt 里写绝对地址，站点根必须配置，不能靠推断。
    expect(CONFIG.siteUrl).toMatch(/^https:\/\//)
  })

  it('archives released versions instead of overwriting them', () => {
    expect(WORKFLOW).toContain('DOCS_SNAPSHOT_VERSION: ${{ steps.version.outputs.snapshot }}')
    // 补快照不能靠挪已经发布的 tag：手动触发要能直接指定快照目录。
    expect(WORKFLOW).toContain('inputs.snapshot')
    // 顶栏 Playground 链接漏传参数只会静默变成 href="undefined"，构建期必须直接报错。
    expect(BUILD).toContain('layout 缺少 playgroundHref')
    expect(WORKFLOW).toContain('bash scripts/docs/publish-gh-pages.sh')
    expect(PUBLISH).toContain('\"${dir%/}\"')
    // 历史快照先铺、本次构建后铺：顺序反了，重建的快照会被旧副本盖掉。
    expect(PUBLISH.indexOf('cp -a "$work/keep/." .')).toBeLessThan(PUBLISH.indexOf('cp -a "$DOCS_DIR/." .'))
    expect(PUBLISH).toContain('versions.json')
  })

  it('publishes to a branch, so old snapshots survive the next release', () => {
    expect(WORKFLOW).not.toContain('upload-pages-artifact')
    expect(WORKFLOW).toContain('contents: write')
  })

  it('strips the scheme off GITHUB_SERVER_URL before building the push url', () => {
    // GITHUB_SERVER_URL 已经是 https://github.com；不剥 scheme 会拼出 host=https 的地址。
    expect(PUBLISH).toContain('SERVER="${SERVER#https://}"')
    expect(PUBLISH).not.toContain('x-access-token:${TOKEN}@${GITHUB_SERVER_URL')
  })
})
