import { copyFile, mkdir, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const src = join(__dirname, '..', 'src', 'react', 'styles.css')
const dest = join(__dirname, '..', 'dist', 'react', 'styles.css')

await mkdir(dirname(dest), { recursive: true })
await copyFile(src, dest)
const wasmSrc = join(__dirname, '..', 'src', 'react', 'export', 'squoosh')
const wasmDest = join(__dirname, '..', 'dist', 'react', 'export', 'squoosh')
await mkdir(wasmDest, { recursive: true })
for (const file of await readdir(wasmSrc)) {
  if (!file.endsWith('.wasm')) continue
  await copyFile(join(wasmSrc, file), join(wasmDest, file))
}
// 字体与 wasm 同一条产物链：构建时进 dist，宿主再按需复制到自己的静态目录。
// 不这样做就得靠运维手工拷——而手工步骤一定会漏，漏了的表现是"预览与导出一致"
// 悄悄失效（字体加载不到就回退），界面上看不出任何异常。
const fontSrc = join(__dirname, '..', 'assets', 'fonts')
const fontDest = join(__dirname, '..', 'dist', 'fonts')
try {
  await mkdir(fontDest, { recursive: true })
  let copied = 0
  for (const file of await readdir(fontSrc)) {
    if (!file.endsWith('.ttf')) continue
    await copyFile(join(fontSrc, file), join(fontDest, file))
    copied += 1
  }
  // manifest 一并带上：宿主要靠它校验自己拿到的字体与校验和一致。
  await copyFile(join(fontSrc, 'manifest.json'), join(fontDest, 'manifest.json')).catch(() => undefined)
  console.log('Copied styles.css, Squoosh wasm and ' + copied + ' font files to dist')
} catch (error) {
  // 字体还没拉取时不阻断构建，但必须明确提示，否则 dist 里少字体无人察觉。
  console.warn('[warn] 字体未复制：' + error.message + '（先运行 node scripts/fetch-fonts.mjs）')
  console.log('Copied styles.css and Squoosh wasm to dist')
}
