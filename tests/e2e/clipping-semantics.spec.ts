import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })

/** CLIP-SEMANTICS-01：窗口/base 与内容独立移动（commit 后语义）。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const EXPORT = '[data-canvasforge-action="export-png"]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'

async function open(page: Page, scenario = 'clipping-raster'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })
  await page.getByLabel('Scenario').selectOption(scenario)
  await page.waitForTimeout(600)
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
  return Boolean(actual && actual.length >= 3 && expected.every((value, index) => Math.abs(actual[index]! - value) <= tolerance))
}

async function setSelectedX(page: Page, rowText: string, value: string): Promise<void> {
  await page.locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: rowText }).first().click()
  const x = page.locator('[data-canvasforge-region="properties-panel"] input[aria-label="X"]').first()
  await x.fill(value)
  await x.press('Enter')
  await page.waitForTimeout(400)
}

async function exportPixel(page: Page, x: number, y: number): Promise<number[] | null> {
  const downloadPromise = page.waitForEvent('download')
  await page.locator(EXPORT).click()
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
    if (!context) return null
    context.drawImage(bitmap, 0, 0)
    return [...context.getImageData(px, py, 1, 1).data]
  }, [bytes.toString('base64'), x, y] as const)
}

test('moving clipped content keeps the base window fixed', async ({ page }) => {
  await open(page)
  await expect.poll(async () => near(await canvasPixel(page, 330, 180), [224, 32, 32]), { timeout: 10_000 }).toBe(true)
  await expect.poll(async () => near(await canvasPixel(page, 500, 180), [32, 160, 96]), { timeout: 10_000 }).toBe(true)
  await setSelectedX(page, 'Clipped shape · red', '300')
  await expect.poll(async () => near(await canvasPixel(page, 500, 180), [224, 32, 32]), { timeout: 10_000 }).toBe(true)
  expect(near(await canvasPixel(page, 310, 180), [255, 255, 255]), 'left window boundary stays at the base edge').toBe(true)
  expect(near(await canvasPixel(page, 700, 180), [255, 255, 255]), 'right window boundary stays at the base edge').toBe(true)
  expect(near(await exportPixel(page, 500, 180), [224, 32, 32]), 'export follows committed content position').toBe(true)
  await expect(page.locator(UNDO)).toBeEnabled()
  await page.locator(UNDO).click()
  await expect.poll(async () => near(await canvasPixel(page, 500, 180), [32, 160, 96]), { timeout: 10_000 }).toBe(true)
})

test('moving the base window keeps content fixed', async ({ page }) => {
  await open(page, 'clipping-base')
  await setSelectedX(page, 'Clipping base · blue square', '50')
  await expect.poll(async () => near(await canvasPixel(page, 330, 180), [255, 255, 255]), { timeout: 10_000 }).toBe(true)
  await expect.poll(async () => near(await canvasPixel(page, 380, 180), [224, 32, 32]), { timeout: 10_000 }).toBe(true)
  expect(near(await canvasPixel(page, 700, 180), [255, 255, 255])).toBe(true)
  expect(near(await exportPixel(page, 380, 180), [224, 32, 32]), 'export follows committed window position').toBe(true)
  await page.locator(UNDO).click()
  await expect.poll(async () => near(await canvasPixel(page, 330, 180), [224, 32, 32]), { timeout: 10_000 }).toBe(true)
})

async function clientPoint(page: Page, documentX: number, documentY: number): Promise<{ x: number; y: number }> {
  return page.evaluate(([docX, docY]) => {
    const viewport = document.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')
    if (!viewport) throw new Error('viewport missing')
    const rect = viewport.getBoundingClientRect()
    const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    return { x: rect.left + panX + docX * zoom, y: rect.top + panY + docY * zoom }
  }, [documentX, documentY] as const)
}

async function dragCanvas(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, onMid?: () => Promise<void>): Promise<void> {
  const start = await clientPoint(page, from.x, from.y)
  const mid = await clientPoint(page, (from.x + to.x) / 2, (from.y + to.y) / 2)
  const end = await clientPoint(page, to.x, to.y)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(mid.x, mid.y, { steps: 4 })
  await page.waitForTimeout(150)
  if (onMid) await onMid()
  await page.mouse.move(end.x, end.y, { steps: 4 })
  await page.waitForTimeout(120)
  await page.mouse.up()
  await page.waitForTimeout(400)
}

test('real pointer drag moves clipped content while the window stays fixed', async ({ page }) => {
  await open(page)
  await page.locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: 'Clipped shape · red' }).first().click()
  let midChecked = false
  await dragCanvas(page, { x: 150, y: 150 }, { x: 350, y: 150 }, async () => {
    midChecked = true
    // content +100, window fixed 320..640: red enters 320..500, still white at 310 and 600
    expect(near(await canvasPixel(page, 450, 180), [224, 32, 32]), 'mid-drag content moved inside the window').toBe(true)
    expect(near(await canvasPixel(page, 310, 180), [255, 255, 255]), 'mid-drag left window edge fixed').toBe(true)
  })
  expect(midChecked).toBe(true)
  expect(near(await canvasPixel(page, 500, 180), [224, 32, 32]), 'content stays moved after release').toBe(true)
  expect(near(await canvasPixel(page, 310, 180), [255, 255, 255]), 'window edge fixed after release').toBe(true)
  await page.locator(UNDO).click()
  await expect.poll(async () => near(await canvasPixel(page, 500, 180), [32, 160, 96]), { timeout: 10_000 }).toBe(true)
})

test('real pointer drag moves the base window while content stays fixed', async ({ page }) => {
  await open(page, 'clipping-base')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: 'Clipping base · blue square' }).first().click()
  await page.waitForTimeout(200)
  let midChecked = false
  await dragCanvas(page, { x: 500, y: 200 }, { x: 600, y: 200 }, async () => {
    midChecked = true
    // window +50 (370..690), content full red: old left edge 330 is white, 430 red
    expect(near(await canvasPixel(page, 330, 180), [255, 255, 255]), 'mid-drag window moved').toBe(true)
    expect(near(await canvasPixel(page, 430, 180), [224, 32, 32]), 'mid-drag content fixed inside moved window').toBe(true)
  })
  expect(midChecked).toBe(true)
  expect(near(await canvasPixel(page, 330, 180), [255, 255, 255]), 'window moved after release').toBe(true)
  expect(near(await canvasPixel(page, 430, 180), [224, 32, 32]), 'content fixed after release').toBe(true)
})
