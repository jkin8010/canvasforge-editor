#!/usr/bin/env node
/**
 * 拉取 Web Font 到本地，产出 manifest。
 *
 * 目的：让客户端预览与 Rust 导出用**同一批字体文件的同一版本**。
 * 只统一渲染器而不统一字体，逐像素一致仍然做不到。
 *
 * 关键点：
 * 1. 请求时不发浏览器 UA——font.im 对浏览器返回 woff2，对默认 UA 返回 **ttf**；
 *    ttf 才是 ab_glyph 与 FontFace 都能吃的格式，也只有同一份文件才算"字体重合"。
 * 2. 每个文件记录 sha256 与字节数：CDN 更新会导致历史文档重新渲染时字形变化，
 *    checksum 是发现这种漂移的唯一手段。
 * 3. 字体不进 git（体积大），manifest 进 git；CI / 首次构建时跑本脚本。
 *
 * 用法：
 *   node scripts/fetch-fonts.mjs [--out assets/fonts] [--cjk-weight 400]
 */

import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const FAMILIES = [
  // 中文
  { family: 'Noto Sans SC', slug: 'noto-sans-sc', weights: [400], cjk: true },
  { family: 'Noto Serif SC', slug: 'noto-serif-sc', weights: [400], cjk: true },
  { family: 'Ma Shan Zheng', slug: 'ma-shan-zheng', weights: [400], cjk: true },
  { family: 'ZCOOL KuaiLe', slug: 'zcool-kuaile', weights: [400], cjk: true },
  { family: 'ZCOOL XiaoWei', slug: 'zcool-xiaowei', weights: [400], cjk: true },
  { family: 'Zhi Mang Xing', slug: 'zhi-mang-xing', weights: [400], cjk: true },
  // 拉丁
  { family: 'Open Sans', slug: 'open-sans', weights: [400, 700], cjk: false },
  { family: 'Roboto', slug: 'roboto', weights: [400, 700], cjk: false },
  { family: 'Lato', slug: 'lato', weights: [400, 700], cjk: false },
  { family: 'Oswald', slug: 'oswald', weights: [400, 700], cjk: false },
  { family: 'Lora', slug: 'lora', weights: [400, 700], cjk: false },
  { family: 'Montserrat', slug: 'montserrat', weights: [400, 700], cjk: false },
  { family: 'Ubuntu', slug: 'ubuntu', weights: [400, 700], cjk: false },
  { family: 'Droid Serif', slug: 'droid-serif', weights: [400, 700], cjk: false },
  { family: 'Indie Flower', slug: 'indie-flower', weights: [400], cjk: false },
  { family: 'Poiret One', slug: 'poiret-one', weights: [400], cjk: false },
  { family: 'Dosis', slug: 'dosis', weights: [400, 700], cjk: false },
  { family: 'Lobster', slug: 'lobster', weights: [400], cjk: false },
  { family: 'Hind', slug: 'hind', weights: [400, 700], cjk: false },
  { family: 'Pacifico', slug: 'pacifico', weights: [400], cjk: false },
]

function readArg(name, fallback) {
  const index = process.argv.indexOf('--' + name)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback
}

const outDir = resolve(readArg('out', 'assets/fonts'))
mkdirSync(outDir, { recursive: true })

const FONT_FACE_URL = /src:\s*url\((https:[^)]+)\)\s*format\('truetype'\)/

async function fetchCss(family, weight) {
  const url =
    'https://fonts.font.im/css2?family=' +
    encodeURIComponent(family).replace(/%20/g, '+') +
    ':wght@' +
    weight +
    '&display=swap'
  const response = await fetch(url, { headers: { accept: 'text/css' } })
  if (!response.ok) throw new Error('CSS 请求失败 ' + response.status + ' for ' + family + ' ' + weight)
  return await response.text()
}

const manifest = []
let totalBytes = 0

for (const entry of FAMILIES) {
  for (const weight of entry.weights) {
    try {
      const css = await fetchCss(entry.family, weight)
      const match = FONT_FACE_URL.exec(css)
      if (!match) {
        console.warn('[skip] ' + entry.family + ' ' + weight + '：CSS 里没有 ttf 源')
        continue
      }
      const response = await fetch(match[1])
      if (!response.ok) throw new Error('字体下载失败 ' + response.status)
      const buffer = Buffer.from(await response.arrayBuffer())
      const file = entry.slug + '-' + weight + '.ttf'
      writeFileSync(join(outDir, file), buffer)
      const sha256 = createHash('sha256').update(buffer).digest('hex')
      manifest.push({
        family: entry.family,
        weight,
        cjk: entry.cjk,
        file,
        bytes: buffer.length,
        sha256,
        source: match[1],
      })
      totalBytes += buffer.length
      console.log('ok  ' + file.padEnd(28) + (buffer.length / 1024).toFixed(0) + ' KB')
    } catch (error) {
      console.warn('[fail] ' + entry.family + ' ' + weight + '：' + error.message)
    }
  }
}

const summary = {
  generatedAt: new Date().toISOString(),
  provider: 'fonts.font.im',
  note: '字形一致性的唯一来源：客户端与 Rust 渲染都必须加载这些文件。',
  totalBytes,
  fonts: manifest,
}
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(summary, null, 2) + '\n')

console.log('')
console.log('fonts: ' + manifest.length + ' / ' + (totalBytes / 1024 / 1024).toFixed(1) + ' MB')
console.log('manifest: ' + join(outDir, 'manifest.json'))
