import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

/**
 * M13：导出预览与导出文件必须逐字节相同。
 *
 * 这是「预览与导出逐像素一致」这条承诺的唯一自动化证据：
 * 预览图不是另画一张，落盘的也不是重新渲染的结果——两边是同一份字节。
 * 一旦有人为了「省一次渲染」改成确认后重渲，这条会立刻失败。
 *
 * 与 export-preview.spec.ts 的区别：那个文件验证导出背景色/背景图的预览效果，
 * 本文件验证预览字节与落盘字节的**同一性**。
 */

test.use({ locale: 'en-US' })

/**
 * 断言方式：**比对 SHA-256**，不比对字节数组。
 *
 * 早先的写法把整张 PNG 转成 number[] 经 CDP 传回 Node，几百 KB 的图会变成十万级
 * 元素的数组，序列化本身就把 30s 超时耗光了——表现为"用例超时"，看起来像功能坏了。
 * 改成两边各自算哈希，只回传 64 个字符。
 */

const IMAGE_INPUT = '[data-canvasforge-import-image]'
const EXPORT_PNG = '[data-canvasforge-action="export-png"]'
const PREVIEW = '[data-canvasforge-export-preview="dialog"]'
const PREVIEW_IMAGE = '[data-canvasforge-export-preview-image]'
const PREVIEW_META = '[data-canvasforge-export-preview-meta]'
const CONFIRM = '[data-canvasforge-export-preview-action="confirm"]'
const CANCEL = '[data-canvasforge-export-preview-action="cancel"]'
const FIXTURE = 'tests/fixtures/png/alpha-padding.png'

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'


/**
 * 等导入真正落到文档里。
 *
 * 导入是异步的（字节写入 IndexedDB → 资产注册 → 文档 patch）。点导出早一步，
 * resolveAssetBase64 就会拿到空字节，渲染器退回降级路径、预览不弹窗——
 * 表现为「预览功能坏了」，实际是竞态。
 */
async function waitForImport(page: Page): Promise<void> {
  // 导入是异步的（字节 → IndexedDB → 资产注册 → 文档 patch → 画布重绘）。
  // 这里没有可靠的 DOM 信号可用：底栏的 "0 assets" 是**存储缓存**统计，
  // 导入到画布不会改变它（踩过这个坑，poll 到超时）。
  // 因此用固定等待；若将来编辑器暴露"文档已就绪"的标记，替换成事件驱动。
  await page.waitForTimeout(2000)
}

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  // ?runtime=wasm 才会挂上 Rust/WASM processor；缺了它导出按钮永远是 disabled，
  // 而"按钮点不动"的表象很容易被误判成 UI bug。
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20000 })
  await expect(page.locator(IMAGE_INPUT)).toBeAttached({ timeout: 30000 })
  // 导出按钮 enabled 才是 processor 真正就绪的信号。
  await expect(page.locator(EXPORT_PNG)).toBeEnabled({ timeout: 30000 })
}

/** 在页面内对预览 blob 求 SHA-256，只回传 hex。 */
async function previewDigest(page: Page): Promise<string> {
  const src = await page.getAttribute(PREVIEW_IMAGE, 'src')
  expect(src).toContain('blob:')
  return await page.evaluate(async (url) => {
    const response = await fetch(url)
    const buffer = await response.arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', buffer)
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
  }, src as string)
}

function fileDigest(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

test('preview bytes equal the downloaded file', async ({ page }) => {
  await open(page)

  // 导入真实 PNG，让渲染走 image 图层路径而不是空白画布。
  await page.locator(IMAGE_INPUT).setInputFiles(FIXTURE)
  await waitForImport(page)
  await expect(page.locator(PREVIEW)).toHaveCount(0)

  await page.locator(EXPORT_PNG).click()
  await expect(page.locator(PREVIEW)).toBeVisible({ timeout: 30000 })
  await expect(page.locator(PREVIEW_META)).toContainText('×')

  const fromPreview = await previewDigest(page)
  expect(fromPreview).toMatch(/^[0-9a-f]{64}$/)

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator(CONFIRM).click(),
  ])
  const path = await download.path()
  expect(path).toBeTruthy()

  // 核心断言：预览与落盘完全一致（同一份字节 → 同一哈希）。
  expect(fileDigest(path as string)).toBe(fromPreview)
  await expect(page.locator(PREVIEW)).toHaveCount(0)
})

test('cancelling the preview writes nothing', async ({ page }) => {
  await open(page)
  await page.locator(IMAGE_INPUT).setInputFiles(FIXTURE)
  await waitForImport(page)

  await page.locator(EXPORT_PNG).click()
  await expect(page.locator(PREVIEW)).toBeVisible({ timeout: 30000 })

  let downloaded = false
  page.on('download', () => {
    downloaded = true
  })
  await page.locator(CANCEL).first().click()
  await expect(page.locator(PREVIEW)).toHaveCount(0)

  await page.waitForTimeout(300)
  expect(downloaded).toBe(false)
})
