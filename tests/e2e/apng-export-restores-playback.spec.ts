import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })
const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const EXPORT = '[data-canvasforge-action="export-png"]'

async function canvasPixel(page: Page, x: number, y: number): Promise<number[]> {
  return page.evaluate(([dx, dy]) => {
    const viewport = document.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')!
    const vr = viewport.getBoundingClientRect()
    const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    for (const canvas of [...viewport.querySelectorAll('canvas')].reverse()) {
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) continue
      const rect = canvas.getBoundingClientRect()
      const dpr = rect.width > 0 ? canvas.width / rect.width : 1
      const px = Math.round((panX + dx * zoom - (rect.left - vr.left)) * dpr)
      const py = Math.round((panY + dy * zoom - (rect.top - vr.top)) * dpr)
      if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) continue
      const pixel = [...context.getImageData(px, py, 1, 1).data]
      if ((pixel[3] ?? 0) > 0) return pixel
    }
    return [0, 0, 0, 0]
  }, [x, y] as const)
}

async function samples(page: Page): Promise<string[]> {
  const values: string[] = []
  for (let index = 0; index < 8; index += 1) {
    values.push((await canvasPixel(page, 240, 180)).join(','))
    await page.waitForTimeout(120)
  }
  return values
}

test('exporting APNG does not freeze the on-canvas APNG playback', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Scenario').selectOption('apng-info')
  await page.waitForTimeout(500)
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await expect(page.locator('[data-canvasforge-apng-canvas-player]')).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(300)

  const before = await samples(page)
  expect(new Set(before).size, 'APNG should animate before export').toBeGreaterThan(1)

  const download = page.waitForEvent('download')
  await page.locator(EXPORT).click()
  await download
  await page.waitForTimeout(500)

  const after = await samples(page)
  expect(new Set(after).size, 'APNG should keep animating after export').toBeGreaterThan(1)
})
