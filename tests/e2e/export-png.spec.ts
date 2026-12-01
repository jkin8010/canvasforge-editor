import { createHash } from 'node:crypto'
import { expect, test, type Browser, type Page } from '@playwright/test'

/**
 * E2-EXPORT-01：文档离屏 PNG 导出。
 * 断言：原生分辨率、Rust 最终编码、zoom/pan/DPR 不变、覆盖层排除、蒙版/背景正确、不可用路径。
 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const EXPORT_BUTTON = '[data-canvasforge-action="export-png"]'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'

async function openPlayground(page: Page, query = '?runtime=wasm'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/${query}`)
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
}

async function waitExportReady(page: Page): Promise<void> {
  await expect(page.locator(EXPORT_BUTTON)).toBeEnabled({ timeout: 30_000 })
}

async function exportPng(page: Page): Promise<Buffer> {
  const downloadPromise = page.waitForEvent('download')
  await page.locator(EXPORT_BUTTON).click()
  const download = await downloadPromise
  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  const bytes = Buffer.concat(chunks)
  expect(bytes.byteLength).toBeGreaterThan(0)
  expect(download.suggestedFilename()).toMatch(/\.png$/)
  return bytes
}

function readPngSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  expect(bytes.subarray(12, 16).toString('ascii')).toBe('IHDR')
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

async function canvasPixel(page: Page, documentX: number, documentY: number): Promise<number[] | null> {
  return page.evaluate(([docX, docY]) => {
    const viewport = document.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')
    if (!viewport) return null
    const viewportRect = viewport.getBoundingClientRect()
    const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    for (const canvas of [...viewport.querySelectorAll('canvas')].reverse()) {
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) continue
      const rect = canvas.getBoundingClientRect()
      const dpr = rect.width > 0 ? canvas.width / rect.width : 1
      const x = Math.round((panX + docX * zoom - (rect.left - viewportRect.left)) * dpr)
      const y = Math.round((panY + docY * zoom - (rect.top - viewportRect.top)) * dpr)
      if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) continue
      const pixel = [...context.getImageData(x, y, 1, 1).data]
      if ((pixel[3] ?? 0) > 0) return pixel
    }
    return null
  }, [documentX, documentY] as const)
}

async function decodeExportedPixels(page: Page, bytes: Buffer, points: ReadonlyArray<{ x: number; y: number }>): Promise<number[][]> {
  return page.evaluate(async ([base64, input]) => {
    const binary = atob(base64)
    const data = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) data[index] = binary.charCodeAt(index)
    const bitmap = await createImageBitmap(new Blob([data], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) return input.map(() => [])
    context.drawImage(bitmap, 0, 0)
    return input.map(({ x, y }) => [...context.getImageData(x, y, 1, 1).data])
  }, [bytes.toString('base64'), points] as const)
}

async function currentZoomPercent(page: Page): Promise<number> {
  const text = (await page.locator('[data-testid="canvas-zoom"]').textContent()) ?? '100%'
  return Number(text.replace('%', ''))
}

async function setZoomAround(page: Page, target: 'low' | 'high'): Promise<void> {
  const plus = page.locator('.canvasforge-canvas-navigation button').nth(2)
  const minus = page.locator('.canvasforge-canvas-navigation button').nth(0)
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const percent = await currentZoomPercent(page)
    if (target === 'low' ? percent <= 60 : percent >= 180) return
    await (target === 'low' ? minus : plus).click()
    await page.waitForTimeout(60)
  }
}

test('exports a native-size PNG through the Rust/WASM encoder', async ({ page }) => {
  await openPlayground(page)
  await waitExportReady(page)
  const bytes = await exportPng(page)
  const size = readPngSize(bytes)
  expect(size).toEqual({ width: 1280, height: 720 })
  await expect(page.locator(EXPORT_BUTTON)).toHaveAttribute('data-canvasforge-export-state', 'idle')
})

test('export output is invariant to viewport zoom and device pixel ratio', async ({ page, browser }) => {
  await openPlayground(page)
  await waitExportReady(page)
  const baseline = sha256(await exportPng(page))

  await setZoomAround(page, 'low')
  const zoomedOut = sha256(await exportPng(page))
  expect(zoomedOut).toBe(baseline)

  await setZoomAround(page, 'high')
  const zoomedIn = sha256(await exportPng(page))
  expect(zoomedIn).toBe(baseline)

  // DPR=2 的独立 context。
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  const page2 = await context.newPage()
  await openPlayground(page2)
  await waitExportReady(page2)
  const dpr2 = sha256(await exportPng(page2))
  expect(dpr2).toBe(baseline)
  await context.close()
})

test('selection overlay and ants are excluded from the exported PNG', async ({ page }) => {
  await openPlayground(page)
  await waitExportReady(page)
  const baseline = sha256(await exportPng(page))
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()

  // 画一个选区（ants 可见）后再导出。
  await page.locator('[data-canvasforge-region="tool-rail"]').getByRole('button', { name: 'Selection', exact: true }).click()
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('Canvas viewport is not visible')
  const [zoom, panX, panY] = (await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  const toScreen = (x: number, y: number) => ({ x: box.x + panX + x * zoom, y: box.y + panY + y * zoom })
  const start = toScreen(300, 160)
  const end = toScreen(520, 300)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator('[data-canvasforge-region="selection-coverage"]')).toBeVisible({ timeout: 20_000 })

  const withSelection = sha256(await exportPng(page))
  expect(withSelection).toBe(baseline)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})

test('masked document exports the visible composite (mask + background)', async ({ page }) => {
  await openPlayground(page)
  await waitExportReady(page)
  await page.getByLabel('Scenario').selectOption('wand-mask')
  await page.waitForTimeout(400)
  const bytes = await exportPng(page)
  expect(readPngSize(bytes)).toEqual({ width: 1280, height: 720 })
  const points = [
    { x: 300, y: 360 },
    { x: 900, y: 360 },
    { x: 640, y: 120 },
    { x: 200, y: 650 },
  ]
  const exported = await decodeExportedPixels(page, bytes, points)
  const distinct = new Set<string>()
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index]!
    const live = await canvasPixel(page, point.x, point.y)
    expect(live, `画布在 ${point.x},${point.y} 应有像素`).not.toBeNull()
    const pixel = exported[index]!
    expect(pixel.length).toBe(4)
    for (let channel = 0; channel < 4; channel += 1) {
      expect(Math.abs((pixel[channel] ?? 0) - (live![channel] ?? 0))).toBeLessThanOrEqual(2)
    }
    distinct.add(`${pixel[0]},${pixel[1]},${pixel[2]},${pixel[3]}`)
  }
  expect(distinct.size).toBeGreaterThan(1)
})

test('export button is disabled without the Rust/WASM runtime', async ({ page }) => {
  await openPlayground(page, '')
  const button = page.locator(EXPORT_BUTTON)
  await expect(button).toBeDisabled({ timeout: 20_000 })
  await expect(button).toHaveAttribute('data-canvasforge-export-state', 'unavailable')
  await expect(page.locator('[data-canvasforge-export-hint]')).toBeVisible()
  let downloaded = false
  page.on('download', () => { downloaded = true })
  await button.click({ force: true }).catch(() => undefined)
  await page.waitForTimeout(500)
  expect(downloaded).toBe(false)
})

/** FIX-EXPORT-ASSETS：不可读资源必须让导出失败（不能缺层成功），且错误文案本地化。 */
test('unreadable assets fail the export with a localized error instead of a partial PNG', async ({ page }) => {
  await openPlayground(page)
  await page.getByLabel('Scenario').selectOption('export-missing-asset')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await waitExportReady(page)
  let downloads = 0
  page.on('download', () => { downloads += 1 })
  await page.locator(EXPORT_BUTTON).click()
  const error = page.locator('[data-canvasforge-export-error]')
  await expect(error).toBeVisible({ timeout: 30_000 })
  await expect(error).toHaveAttribute('data-canvasforge-export-error', 'missing-assets')
  await expect(error).toContainText(/resource|image or mask/i)
  await page.waitForTimeout(700)
  expect(downloads, '缺资源时不得触发下载').toBe(0)

  // 切回可读场景后导出恢复正常（错误状态不应粘住）。
  await page.getByLabel('Scenario').selectOption('selection-solid')
  await page.waitForTimeout(600)
  await waitExportReady(page)
  const bytes = await exportPng(page)
  expect(readPngSize(bytes).width).toBe(1280)
})
