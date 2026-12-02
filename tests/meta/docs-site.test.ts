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
  sections: { id: string; dir?: string; files?: string[] }[]
}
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

  it('archives released versions instead of overwriting them', () => {
    expect(WORKFLOW).toContain('DOCS_SNAPSHOT_VERSION: ${{ steps.version.outputs.snapshot }}')
    expect(WORKFLOW).toContain('bash scripts/docs/publish-gh-pages.sh')
    expect(PUBLISH).toContain('\"${dir%/}\"')
    expect(PUBLISH).toContain('versions.json')
  })

  it('publishes to a branch, so old snapshots survive the next release', () => {
    expect(WORKFLOW).not.toContain('upload-pages-artifact')
    expect(WORKFLOW).toContain('contents: write')
  })
})
