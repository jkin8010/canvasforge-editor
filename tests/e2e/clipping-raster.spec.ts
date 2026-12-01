import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** CLIP-RASTER-01：shape/text/group + group base 的离屏栅格实时裁剪。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const EXPORT = '[data-canvasforge-action="export-png"]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })
  await page.getByLabel('Scenario').selectOption('clipping-raster')
  await page.waitForTimeout(800)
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

async function canvasHasYellowText(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const viewport = document.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')
    if (!viewport) return false
    const viewportRect = viewport.getBoundingClientRect()
    const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    for (const canvas of [...viewport.querySelectorAll('canvas')].reverse()) {
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) continue
      const rect = canvas.getBoundingClientRect()
      const dpr = rect.width > 0 ? canvas.width / rect.width : 1
      for (let docY = 300; docY <= 380; docY += 4) {
        for (let docX = 320; docX <= 640; docX += 4) {
          const x = Math.round((panX + docX * zoom - (rect.left - viewportRect.left)) * dpr)
          const y = Math.round((panY + docY * zoom - (rect.top - viewportRect.top)) * dpr)
          if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) continue
          const pixel = context.getImageData(x, y, 1, 1).data
          if (pixel[0]! > 150 && pixel[1]! > 60 && pixel[2]! < 100 && pixel[3]! > 0) return true
        }
      }
    }
    return false
  })
}

function near(actual: number[] | null, expected: readonly number[], tolerance = 24): boolean {
  return Boolean(actual && actual.length >= 3 && expected.every((value, index) => Math.abs(actual[index]! - value) <= tolerance))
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

test('Leafer rasterizes clipped shape/text/group against a group base and export matches', async ({ page }) => {
  await open(page)
  expect(near(await canvasPixel(page, 350, 180), [224, 32, 32]), 'clipped shape inside base must be red').toBe(true)
  expect(await canvasHasYellowText(page), 'clipped text must be visible in the base square').toBe(true)
  expect(near(await canvasPixel(page, 400, 440), [32, 160, 96]), 'clipped group content inside base must be green').toBe(true)
  expect(near(await canvasPixel(page, 100, 100), [255, 255, 255]), 'outside group base must be white').toBe(true)

  const bytes = await exportPng(page)
  const [shape, group, outside] = await exportedPixels(page, bytes, [{ x: 350, y: 180 }, { x: 400, y: 440 }, { x: 100, y: 100 }])
  expect(near(shape ?? null, [224, 32, 32])).toBe(true)
  expect(near(group ?? null, [32, 160, 96])).toBe(true)
  expect(near(outside ?? null, [255, 255, 255])).toBe(true)
})

test('group base opacity updates realtime and Undo restores one history entry', async ({ page }) => {
  await open(page)
  const before = await canvasPixel(page, 350, 180)
  await page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="group"]`).filter({ hasText: 'Clipping base · group' }).first().click()
  await openPanel(page, 'canvasforge.builtin.properties')
  const opacity = page.locator('[data-canvasforge-region="properties-panel"] input[type="range"][max="1"]').first()
  await opacity.fill('0.5')
  await expect.poll(async () => {
    const pixel = await canvasPixel(page, 350, 180)
    return Boolean(pixel && before && (pixel[0] !== before[0] || pixel[1] !== before[1] || pixel[2] !== before[2]))
  }, { timeout: 10_000 }).toBe(true)
  await expect(page.locator(UNDO)).toBeEnabled()
  await page.locator(UNDO).click()
  await expect.poll(async () => near(await canvasPixel(page, 350, 180), before ?? [224, 32, 32]), { timeout: 10_000 }).toBe(true)
})
