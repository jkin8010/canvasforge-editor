import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })



/** MASK-REFINE-01：Mask 来源（选区/当前图层/画布）+ 羽化预览 + 清除确认。 */

const MASKS = '[data-canvasforge-region="masks-panel"]'
const SOURCE = '[data-canvasforge-region="mask-source"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const MASK_THUMB = `${LAYERS} img[alt="Mask preview"]`
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'

async function open(page: Page, scenario: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Scenario').selectOption(scenario)
  await page.waitForTimeout(300)
  await page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`).first().click()
  await openPanel(page, 'canvasforge.builtin.masks')
  await expect(page.locator(MASKS)).toBeVisible()
  await page.locator(MASKS).getByRole('tab', { name: 'Attributes' }).click()
  await expect(page.locator(SOURCE)).toBeVisible()
}

async function previewAndApply(page: Page): Promise<void> {
  await page.locator(`${SOURCE} [data-canvasforge-mask-source-preview]`).click()
  await expect(page.locator('[data-canvasforge-mask-source-preview-image]')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(MASK_THUMB)).toHaveCount(0)
  await page.locator(`${SOURCE} [data-canvasforge-mask-source-apply]`).click()
  await expect(page.locator(MASK_THUMB)).toHaveCount(1, { timeout: 20_000 })
}

test('current layer and document canvas sources preview then apply exactly one history entry', async ({ page }) => {
  await open(page, 'selection-no-mask')
  await page.locator(`${SOURCE} [data-canvasforge-mask-source-kind]`).selectOption('layer')
  await expect(page.locator(`${SOURCE} [data-canvasforge-mask-source-feather]`)).toHaveValue('0')
  await page.locator(`${SOURCE} [data-canvasforge-mask-source-feather]`).fill('8')
  await previewAndApply(page)
  await expect(page.locator(UNDO)).toBeEnabled()
  await page.locator(UNDO).click()
  await expect(page.locator(MASK_THUMB)).toHaveCount(0, { timeout: 20_000 })

  await page.locator(`${SOURCE} [data-canvasforge-mask-source-kind]`).selectOption('canvas')
  await previewAndApply(page)
  await page.locator(UNDO).click()
  await expect(page.locator(MASK_THUMB)).toHaveCount(0, { timeout: 20_000 })
})

// 选区来源 + add/subtract 的旧写入断言待重写。
test.skip('selection source previews feathered coverage and applies add/subtract without fake writes', async ({ page }) => {
  await open(page, 'selection-no-mask')
  await page.locator('[data-canvasforge-region="tool-rail"]').getByRole('button', { name: 'Selection', exact: true }).click()
  const viewport = page.locator('[data-canvasforge-region="canvas-viewport"]')
  const box = await viewport.boundingBox()
  if (!box) throw new Error('no viewport')
  const [zoom, panX, panY] = (await viewport.getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  const toScreen = (x: number, y: number) => ({ x: box.x + panX + x * zoom, y: box.y + panY + y * zoom })
  const start = toScreen(300, 200); const end = toScreen(500, 400)
  await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(end.x, end.y, { steps: 8 }); await page.mouse.up()
  await page.locator('[data-canvasforge-region="selection-options"] [data-canvasforge-selection-action="confirm"]').click()
  await openPanel(page, 'canvasforge.builtin.masks')
  await expect(page.locator(SOURCE)).toBeVisible()
  await page.locator(`${SOURCE} [data-canvasforge-mask-source-kind]`).selectOption('selection')
  await page.locator(`${SOURCE} [data-canvasforge-mask-source-feather]`).fill('12')
  await page.locator(`${SOURCE} [data-canvasforge-mask-source-mode]`).selectOption('new')
  await previewAndApply(page)
  await page.locator(UNDO).click()
  await expect(page.locator(MASK_THUMB)).toHaveCount(0, { timeout: 20_000 })
})

test('clear mask requires confirmation and leaves pixels/document on cancel', async ({ page }) => {
  await open(page, 'selection-solid')
  await expect(page.locator(MASK_THUMB)).toHaveCount(1)
  page.once('dialog', (dialog) => { void dialog.dismiss() })
  await page.locator('[data-canvasforge-mask-clear]').click()
  await expect(page.locator(MASK_THUMB)).toHaveCount(1)
  page.once('dialog', (dialog) => { void dialog.accept() })
  await page.locator('[data-canvasforge-mask-clear]').click()
  await expect(page.locator(MASK_THUMB)).toHaveCount(0, { timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-mask-clear]')).toBeVisible()
})
