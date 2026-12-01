// @vitest-environment node
/**
 * 字体一致性锁：
 * 客户端 fontFileName() 产出的文件名，必须与 scripts/fetch-fonts.mjs 下载的 manifest 完全对应。
 *
 * 这条测试的意义：如果两边命名规则漂移，客户端会去加载不存在的文件、
 * 静默回退 CDN，于是"统一字体"这件事悄然失效——而界面上看不出任何异常。
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { ALL_FONTS, fontFileName, fontFiles } from '../../src/react/fonts/font-catalog.js'

const MANIFEST_PATH = join(process.cwd(), 'assets/fonts/manifest.json')
const hasManifest = existsSync(MANIFEST_PATH)

interface ManifestEntry {
  family: string
  weight: number
  cjk: boolean
  file: string
  bytes: number
  sha256: string
}

function loadManifest(): ManifestEntry[] {
  const parsed = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as { fonts: ManifestEntry[] }
  return parsed.fonts
}

describe('font file naming', () => {
  it('kebab-cases family names', () => {
    expect(fontFileName('Noto Sans SC', 400)).toBe('noto-sans-sc-400.ttf')
    expect(fontFileName('ZCOOL KuaiLe', 400)).toBe('zcool-kuaile-400.ttf')
    expect(fontFileName('Pacifico', 400)).toBe('pacifico-400.ttf')
  })

  it('lists one file per weight', () => {
    const roboto = ALL_FONTS.find((font) => font.family === 'Roboto')
    expect(roboto).toBeDefined()
    expect(fontFiles(roboto!)).toEqual(['roboto-400.ttf', 'roboto-700.ttf'])
  })

  it('returns no files for system fonts', () => {
    const system = ALL_FONTS.find((font) => font.family === 'sans-serif')
    expect(fontFiles(system!)).toEqual([])
  })
})

describe.skipIf(!hasManifest)('manifest alignment', () => {
  it('every manifest file name matches fontFileName', () => {
    const mismatches = loadManifest()
      .filter((entry) => entry.file !== fontFileName(entry.family, entry.weight))
      .map((entry) => entry.file + ' != ' + fontFileName(entry.family, entry.weight))
    expect(mismatches).toEqual([])
  })

  it('covers every loadable catalog font', () => {
    const manifest = loadManifest()
    const missing: string[] = []
    for (const font of ALL_FONTS.filter((entry) => entry.loadable)) {
      for (const weight of font.weights) {
        if (!manifest.some((entry) => entry.family === font.family && entry.weight === weight)) {
          missing.push(font.family + '@' + weight)
        }
      }
    }
    expect(missing).toEqual([])
  })

  it('records sha256 for every file', () => {
    for (const entry of loadManifest()) {
      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(entry.bytes).toBeGreaterThan(0)
    }
  })
})
