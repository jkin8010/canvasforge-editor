import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })

/** 原生 mask（grayscale / pixel / path）与 clipping 的像素回归。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'

async function open(page: Page, scenario: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Scenario').selectOption(scenario)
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

for (const scenario of ['wand-mask', 'wand-vector-mask'] as const) {
  test(`${scenario}: native mask keeps the masked band and hides the rest`, async ({ page }) => {
    await open(page, scenario)
    expect(near(await canvasPixel(page, 400, 300), [32, 160, 32])).toBe(true)
    expect(near(await canvasPixel(page, 200, 100), [224, 32, 32])).toBe(true)
    expect(near(await canvasPixel(page, 700, 300), [224, 32, 32])).toBe(true)
  })
}

test('wand-vector-mask-inverted: inverted native mask swaps visible region', async ({ page }) => {
  await open(page, 'wand-vector-mask-inverted')
  expect(near(await canvasPixel(page, 400, 300), [224, 32, 32])).toBe(true)
  expect(near(await canvasPixel(page, 200, 100), [32, 160, 32])).toBe(true)
})

test('wand-group: group mask clips children through native group mask', async ({ page }) => {
  await open(page, 'wand-group')
  expect(near(await canvasPixel(page, 400, 300), [32, 160, 32])).toBe(true)
  expect(near(await canvasPixel(page, 200, 100), [224, 32, 32])).toBe(true)
})

test('wand-group-mask-shape: group mask clips a shape child', async ({ page }) => {
  await open(page, 'wand-group-mask-shape')
  expect(near(await canvasPixel(page, 550, 350), [32, 80, 224])).toBe(true)
  expect(near(await canvasPixel(page, 680, 350), [224, 32, 32])).toBe(true)
})

test('wand-shape-mask: shape self-mask keeps its native path/fill', async ({ page }) => {
  await open(page, 'wand-shape-mask')
  expect(near(await canvasPixel(page, 660, 180), [32, 80, 224])).toBe(true)
  expect(near(await canvasPixel(page, 780, 180), [224, 32, 32])).toBe(true)
})

test('clipping-raster: native clipping group clips shape/text/group content', async ({ page }) => {
  await open(page, 'clipping-raster')
  expect(near(await canvasPixel(page, 350, 250), [224, 32, 32])).toBe(true)
  expect(near(await canvasPixel(page, 100, 100), [255, 255, 255])).toBe(true)
  expect(near(await canvasPixel(page, 600, 300), [32, 160, 96])).toBe(true)
})

test('wand-text-mask: text self-mask clips glyphs through native pixel mask', async ({ page }) => {
  await open(page, 'wand-text-mask')
  // mask 源只露出文本左半（x 150..360）；左半字形可见，右半被裁掉。
  const left = await canvasPixel(page, 200, 590)
  const right = await canvasPixel(page, 500, 590)
  expect(left, 'left glyph should be visible').not.toBeNull()
  expect((left![0] ?? 255) < 80, 'left glyph is dark text').toBe(true)
  // 底层 fixture 是红色；右半被遮罩后应露出红色而不是文字。
  expect(near(right, [224, 32, 32], 24), 'right glyph should be masked out').toBe(true)
})

test('wand-text-mask: masked text can still be edited through the native text editor', async ({ page }) => {
  await open(page, 'wand-text-mask')
  const viewport = page.locator(VIEWPORT)
  const box = await viewport.boundingBox()
  const [zoom, panX, panY] = ((await viewport.getAttribute('data-canvasforge-viewport')) ?? '1,0,0').split(',').map(Number) as [number, number, number]
  await page.mouse.dblclick(box!.x + panX + 200 * zoom, box!.y + panY + 590 * zoom)
  const editor = page.locator('.leafer-text-editor[contenteditable="true"]')
  await expect(editor).toBeVisible({ timeout: 10_000 })
  await editor.fill('MASKED')
  await editor.press('Escape')
  await expect(page.getByLabel('Text content')).toHaveValue('MASKED')
})

test('shape self-mask can be inverted without falling back to a baked image', async ({ page }) => {
  await open(page, 'wand-shape-mask')
  await page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item').filter({ hasText: 'Wand · shape' }).first().click()
  await page.locator('[data-canvasforge-dock-rail-item="canvasforge.builtin.masks"]').click()
  const panel = page.locator('[data-canvasforge-region="masks-panel"]')
  await panel.getByRole('tab', { name: 'Attributes' }).click()
  expect(near(await canvasPixel(page, 660, 180), [32, 80, 224])).toBe(true)
  expect(near(await canvasPixel(page, 780, 180), [224, 32, 32])).toBe(true)
  await panel.getByLabel('Invert').click()
  await page.waitForTimeout(300)
  expect(near(await canvasPixel(page, 660, 180), [224, 32, 32])).toBe(true)
  expect(near(await canvasPixel(page, 780, 180), [32, 80, 224])).toBe(true)
})


test('text self-mask inversion uses the accepted baked projection', async ({ page }) => {
  await open(page, 'wand-text-mask')
  await page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item').filter({ hasText: 'Wand · text' }).first().click()
  await page.locator('[data-canvasforge-dock-rail-item="canvasforge.builtin.masks"]').click()
  const panel = page.locator('[data-canvasforge-region="masks-panel"]')
  await panel.getByRole('tab', { name: 'Attributes' }).click()
  // fixture 的 mask source 覆盖全部 WAND 字形：非反相可见，反相应整体隐藏并露出底色。
  const before = await canvasPixel(page, 200, 590)
  expect(before, 'glyph should be visible before inversion').not.toBeNull()
  expect((before![0] ?? 255) < 80).toBe(true)
  await panel.getByLabel('Invert').click()
  await page.waitForTimeout(300)
  for (const x of [180, 200, 240, 260]) {
    expect(near(await canvasPixel(page, x, 590), [224, 32, 32], 24), `inverted glyph at x=${x} should be hidden`).toBe(true)
  }
})
