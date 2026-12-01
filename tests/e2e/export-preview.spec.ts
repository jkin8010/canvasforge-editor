import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })

/** CUT-EXPORT-02：自定义换底画布预览与导出同源。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'
const GREEN_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFUlEQVR4nGNk+M/wn4GBgYEJRIAwAB4YAgKxtDcvAAAAAElFTkSuQmCC'

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
}

async function docPoint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const viewport = page.locator(VIEWPORT)
  const box = await viewport.boundingBox()
  const [zoom, panX, panY] = ((await viewport.getAttribute('data-canvasforge-viewport')) ?? '1,0,0').split(',').map(Number) as [number, number, number]
  if (!box) throw new Error('viewport missing')
  return { x: box.x + panX + x * zoom, y: box.y + panY + y * zoom }
}

async function previewPixel(page: Page, x: number, y: number): Promise<number[]> {
  const point = await docPoint(page, x, y)
  const shot = await page.screenshot({ clip: { x: Math.round(point.x) - 1, y: Math.round(point.y) - 1, width: 3, height: 3 } })
  return page.evaluate(async (base64) => {
    const binary = atob(base64)
    const data = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) data[index] = binary.charCodeAt(index)
    const bitmap = await createImageBitmap(new Blob([data], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) return []
    context.drawImage(bitmap, 0, 0)
    return [...context.getImageData(1, 1, 1, 1).data]
  }, shot.toString('base64'))
}

async function exportPixel(page: Page, x: number, y: number): Promise<number[]> {
  const downloadPromise = page.waitForEvent('download')
  await page.locator('[data-canvasforge-action="export-png"]').click()
  const download = await downloadPromise
  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  const bytes = Buffer.concat(chunks)
  return page.evaluate(async ([base64, px, py]) => {
    const binary = atob(base64)
    const data = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) data[index] = binary.charCodeAt(index)
    const bitmap = await createImageBitmap(new Blob([data], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) return []
    context.drawImage(bitmap, 0, 0)
    return [...context.getImageData(px, py, 1, 1).data]
  }, [bytes.toString('base64'), x, y] as const)
}

function near(actual: number[], expected: readonly number[], tolerance = 24): boolean {
  return expected.every((value, index) => Math.abs(actual[index]! - value) <= tolerance)
}

test('custom color/image preview matches the exported pixels and writes no history', async ({ page }) => {
  await open(page)
  await expect(page.locator(UNDO)).toBeDisabled()

  await page.locator('[data-canvasforge-backdrop]').selectOption('custom-color')
  await page.locator('[data-canvasforge-backdrop-color]').evaluate((element) => {
    const input = element as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, '#ff00ff')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await page.waitForTimeout(300)
  expect(near(await previewPixel(page, 40, 40), [255, 0, 255])).toBe(true)

  // 导出背景下拉是悬停浮层：先悬停导出按钮让面板可交互。
  await page.locator('[data-canvasforge-action="export-png"]').hover()
  await page.locator('[data-canvasforge-export-background]').selectOption('custom-color')
  await page.locator('[data-canvasforge-export-background-color]').evaluate((element) => {
    const input = element as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, '#ff00ff')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(near(await exportPixel(page, 40, 40), [255, 0, 255])).toBe(true)

  // Custom image: preview and export both cover-fit the same local image.
  await page.locator('[data-canvasforge-backdrop]').selectOption('custom-image')
  await page.locator('[data-canvasforge-backdrop-image]').setInputFiles({
    name: 'green.png', mimeType: 'image/png', buffer: Buffer.from(GREEN_PNG_BASE64, 'base64'),
  })
  await page.waitForTimeout(300)
  expect(near(await previewPixel(page, 40, 40), [0, 255, 0])).toBe(true)
  await page.locator('[data-canvasforge-action="export-png"]').hover()
  await page.locator('[data-canvasforge-export-background]').selectOption('custom-image')
  await page.locator('[data-canvasforge-export-background-image]').setInputFiles({
    name: 'green.png', mimeType: 'image/png', buffer: Buffer.from(GREEN_PNG_BASE64, 'base64'),
  })
  await page.waitForTimeout(200)
  expect(near(await exportPixel(page, 40, 40), [0, 255, 0])).toBe(true)

  // Invalid local image is reported and does not write history.
  await page.locator('[data-canvasforge-backdrop-image]').setInputFiles({
    name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('not-a-png'),
  })
  await expect(page.locator('[data-canvasforge-backdrop-error]')).toBeVisible()
  await expect(page.locator(UNDO)).toBeDisabled()

  // Returning to an existing backdrop mode still works.
  await page.locator('[data-canvasforge-backdrop]').selectOption('document')
  await page.waitForTimeout(300)
  expect(near(await previewPixel(page, 40, 40), [255, 255, 255])).toBe(true)
})
