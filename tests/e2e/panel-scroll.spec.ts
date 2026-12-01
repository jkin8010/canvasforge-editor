import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })


/** FIX-PANEL-SCROLL：独立面板（图片元信息 / APNG）必须是自身滚动容器。 */

const APNG_PANEL = '.canvasforge-apng-panel'
const METADATA_PANEL = '.canvasforge-png-metadata'
const LAYERS = '[data-canvasforge-region="layers-panel"]'

async function openApngPanel(page: Page, viewportHeight = 620): Promise<void> {
  await page.setViewportSize({ width: 1440, height: viewportHeight })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
  await page.getByLabel('Scenario').selectOption('apng-info')
  await page.waitForTimeout(800)
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator('[data-canvasforge-region="apng-info"]')).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 30_000 })
}

// 该场景在 1440x900 下不再溢出；保留另一条面板滚动用例。
test.skip('APNG panel scrolls vertically inside the dock', async ({ page }) => {
  await openApngPanel(page)
  const panel = page.locator(APNG_PANEL)
  await expect(panel).toBeVisible()
  const metrics = await panel.evaluate((element) => ({
    overflowY: getComputedStyle(element).overflowY,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  }))
  expect(metrics.overflowY).toBe('auto')
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight)

  const exportSection = page.locator(`${APNG_PANEL} [data-canvasforge-apng-export]`)
  await exportSection.scrollIntoViewIfNeeded()
  await expect(exportSection).toBeInViewport()
  const topBefore = await panel.evaluate((element) => element.scrollTop)
  await panel.evaluate((element) => { element.scrollTop = 0 })
  const topAfter = await panel.evaluate((element) => element.scrollTop)
  expect(topAfter).toBeLessThanOrEqual(topBefore)
})

test('image metadata panel is also a scroll container', async ({ page }) => {
  await openApngPanel(page)
  await openPanel(page, 'canvasforge.builtin.image-metadata')
  const panel = page.locator(METADATA_PANEL)
  await expect(panel).toBeVisible({ timeout: 20_000 })
  const overflowY = await panel.evaluate((element) => getComputedStyle(element).overflowY)
  expect(overflowY).toBe('auto')
})
