import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** CLIP-RENDER-01：clipping 在 Leafer/Fabric 实时与导出中的像素语义。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const MASKS = '[data-canvasforge-region="masks-panel"]'
const EXPORT = '[data-canvasforge-action="export-png"]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'

async function open(page: Page, query = '/?runtime=wasm'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })
  await page.getByLabel('Scenario').selectOption('clipping-base')
  await page.waitForTimeout(500)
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

function near(actual: number[] | null, expected: readonly number[], tolerance = 24): boolean {
  if (!actual || actual.length < 3) return false
  return expected.every((value, index) => Math.abs(actual[index]! - value) <= tolerance)
}

async function exportPng(page: Page): Promise<Buffer> {
  const downloadPromise = page.waitForEvent('download')
  await page.locator(EXPORT).click()
  const download = await downloadPromise
  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

async function exportedPixels(page: Page, bytes: Buffer, points: ReadonlyArray<{ x: number; y: number }>): Promise<number[][]> {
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

test('Leafer realtime clips to base alpha and exported PNG matches', async ({ page }) => {
  await open(page)
  expect(near(await canvasPixel(page, 400, 300), [224, 32, 32]), 'inside base must show clipped red').toBe(true)
  expect(near(await canvasPixel(page, 100, 100), [255, 255, 255]), 'outside base must show white canvas').toBe(true)
  const bytes = await exportPng(page)
  const [inside, outside] = await exportedPixels(page, bytes, [{ x: 400, y: 300 }, { x: 100, y: 100 }])
  expect(near(inside ?? null, [224, 32, 32]), 'export inside base must be clipped red').toBe(true)
  expect(near(outside ?? null, [255, 255, 255]), 'export outside base must be white').toBe(true)
})

// 裁剪开关已移出 Masks 面板（原生 clipping 走图层关系），旧用例待重写。
test.skip('clipping toggle and base opacity update realtime without breaking the base', async ({ page }) => {
  await open(page)
  await page.locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: 'Clipped · red fill' }).click()
  await openPanel(page, 'canvasforge.builtin.masks')
  await expect(page.locator(MASKS)).toBeVisible()
  await page.locator(MASKS).getByRole('tab', { name: 'Attributes' }).click()
  await page.locator(MASKS).getByRole('switch', { name: 'Enabled', exact: true }).uncheck()
  await expect.poll(async () => near(await canvasPixel(page, 100, 100), [224, 32, 32]), { timeout: 10_000 }).toBe(true)
  await page.locator(MASKS).getByRole('switch', { name: 'Enabled', exact: true }).check()
  await expect.poll(async () => near(await canvasPixel(page, 100, 100), [255, 255, 255]), { timeout: 10_000 }).toBe(true)

  await openPanel(page, 'canvasforge.builtin.properties')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: 'Clipping base · blue square' }).first().click()
  const opacity = page.locator('[data-canvasforge-region="properties-panel"] input[type="range"][max="1"]').first()
  await opacity.fill('0.5')
  await expect.poll(async () => { const pixel = await canvasPixel(page, 400, 300); return pixel !== null && pixel[0]! < 224 }, { timeout: 10_000 }).toBe(true)
  await opacity.fill('1')
  await expect.poll(async () => near(await canvasPixel(page, 400, 300), [224, 32, 32]), { timeout: 10_000 }).toBe(true)
})
