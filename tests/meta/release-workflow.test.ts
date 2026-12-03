/**
 * 发布通道守卫：`latest` 是 npmjs.com 包页面、裸 `npm install` 和页面 README 的唯一来源。
 *
 * 此前 release.yml 把带 `-alpha` 的版本一律发到 `alpha` dist-tag，`latest` 就停在第一次发布
 * （0.1.0-alpha）上，页面长期显示旧版本、裸安装拿到的是过期 API。这条测试钉住「默认发 latest」。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
const WORKFLOW = readFileSync(resolve(ROOT, '.github/workflows/release.yml'), 'utf8')

describe('release workflow', () => {
  it('publishes to the latest dist-tag unless a channel is passed explicitly', () => {
    expect(WORKFLOW).toContain("TAG=\"${DIST_TAG_INPUT:-latest}\"")
    expect(WORKFLOW).toContain("npm publish --access public --provenance --tag \"$TAG\"")
  })

  it('offers an explicit channel input for one-off publications', () => {
    expect(WORKFLOW).toContain('dist_tag:')
    expect(WORKFLOW).toContain('default: latest')
  })

  it('refuses to publish a tag that does not match the package version', () => {
    expect(WORKFLOW).toContain("[ \"$GITHUB_REF_NAME\" != \"v$VERSION\" ]")
  })
})
