import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** E6-APNG-01：APNG 容器/帧信息面板。 */

const PANEL = '[data-canvasforge-region="png-metadata"]'
const APNG = '[data-canvasforge-region="apng-info"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const PROPERTIES = '[data-canvasforge-region="properties-panel"]'

async function open(page: Page, query = '/?runtime=wasm'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-region="canvas-viewport"]')).toBeVisible()
  if (query.includes('runtime=wasm')) await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
}

async function selectScenario(page: Page, scenario: string): Promise<void> {
  await page.getByLabel('Scenario').selectOption(scenario)
  await openPanel(page, 'canvasforge.builtin.layers')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await page.waitForTimeout(300)
  const detailsTab = page.locator('[data-canvasforge-apng-tab="details"]')
  if (await detailsTab.count() > 0) await detailsTab.click()
}

test('APNG frame table shows frame count, loop, rects, delays and dispose/blend', async ({ page }) => {
  await open(page)
  await selectScenario(page, 'apng-info')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 20_000 })
  await expect(page.locator(`${APNG} [data-canvasforge-apng-summary]`)).toContainText('3 frames · loop infinite · 80×60')
  const frames = page.locator(`${APNG} [data-canvasforge-apng-frame]`)
  await expect(frames).toHaveCount(3)
  await expect(frames.nth(0)).toContainText('0,0 80×60')
  await expect(frames.nth(0)).toContainText('100 ms')
  await expect(frames.nth(0)).toContainText('Dispose: none')
  await expect(frames.nth(0)).toContainText('Blend: source')
  await expect(frames.nth(0)).toContainText('default image')
  await expect(frames.nth(1)).toContainText('10,10 40×30')
  await expect(frames.nth(1)).toContainText('20 ms')
  await expect(frames.nth(1)).toContainText('Dispose: background')
  await expect(frames.nth(1)).toContainText('Blend: over')
  await expect(frames.nth(2)).toContainText('20,20 20×20')
  await expect(frames.nth(2)).toContainText('50 ms')
  await expect(frames.nth(2)).toContainText('Dispose: previous')
})

test('ordinary PNG shows a static (not animated) APNG section', async ({ page }) => {
  await open(page)
  await selectScenario(page, 'png-metadata')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 20_000 })
  await expect(page.locator(`${APNG} [data-canvasforge-apng-summary]`)).toHaveAttribute('data-canvasforge-apng-summary', 'static')
  await expect(page.locator(APNG)).toContainText('Not animated')
  await expect(page.locator(`${APNG} [data-canvasforge-apng-frame]`)).toHaveCount(0)
})

test('switching scenarios refreshes the APNG section without stale frames', async ({ page }) => {
  await open(page)
  await selectScenario(page, 'apng-info')
  await expect(page.locator(`${APNG} [data-canvasforge-apng-frame]`)).toHaveCount(3)
  await selectScenario(page, 'png-metadata')
  await expect(page.locator(`${APNG} [data-canvasforge-apng-frame]`)).toHaveCount(0)
  await selectScenario(page, 'apng-info')
  await expect(page.locator(`${APNG} [data-canvasforge-apng-frame]`)).toHaveCount(3)
})

test('without Rust/WASM the APNG section is unavailable', async ({ page }) => {
  await open(page, '/')
  await page.getByLabel('Scenario').selectOption('apng-info')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'unavailable')
  await expect(page.locator(`${APNG} [data-canvasforge-apng-unavailable]`)).toBeVisible()
})
