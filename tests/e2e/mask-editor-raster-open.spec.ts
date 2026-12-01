import { expect, test } from '@playwright/test'
test.use({ locale: 'en-US' })
const MODAL = '[data-canvasforge-region="mask-editor-modal"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
test('raster mask still opens the grayscale editor', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await page.getByLabel('Scenario').selectOption('wand-mask')
  await page.waitForTimeout(500)
  const row = page.locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: 'Wand · top' }).first()
  await row.locator('.canvasforge-layer-mask-cell').dblclick()
  await expect(page.locator(MODAL)).toBeVisible({ timeout: 10_000 })
  await expect(page.locator(MODAL)).toHaveAttribute('data-mask-editor-mode', 'raster')
  await expect(page.locator(MODAL).locator('[data-canvasforge-action="mask-editor-save"]')).toBeDisabled()
  await page.locator(MODAL).getByRole('button', { name: 'Close' }).click()
  await expect(page.locator(MODAL)).toHaveCount(0)
})
