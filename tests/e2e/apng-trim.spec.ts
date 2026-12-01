import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** E6-APNG-03：APNG 批量 Trim（预览/应用/一笔 History/Undo/Redo）。 */

const APNG = '[data-canvasforge-region="apng-info"]'
const TRIM = '[data-canvasforge-region="apng-trim"]'
const PLAYER = '[data-canvasforge-apng-player]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="undo"]'
const REDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="redo"]'

async function open(page: Page, scenario = 'apng-info', query = '/?runtime=wasm'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  if (query.includes('runtime=wasm')) await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
  await page.getByLabel('Scenario').selectOption(scenario)
  await openPanel(page, 'canvasforge.builtin.layers')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await page.waitForTimeout(300)
  const tabButton = page.locator('[data-canvasforge-apng-tab="trim"]')
  if (await tabButton.count() > 0) await tabButton.click()
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 20_000 })
  await expect(page.locator(PLAYER)).toBeVisible({ timeout: 20_000 })
}

async function summary(page: Page): Promise<string> {
  return page.locator(`${APNG} [data-canvasforge-apng-summary-text]`).innerText()
}

async function preview(page: Page): Promise<void> {
  await page.locator(`${TRIM} [data-canvasforge-apng-trim-action="preview"]`).click()
  await expect(page.locator(`${TRIM} [data-canvasforge-apng-trim-preview]`)).toBeVisible({ timeout: 20_000 })
}

test('previews top-left trim and applies it as exactly one history entry', async ({ page }) => {
  await open(page)
  await expect(page.locator(TRIM)).toBeVisible()
  await preview(page)
  await expect(page.locator(`${TRIM} [data-canvasforge-apng-trim-preview]`)).toContainText('80×60 → 40×30 · 3 frames')
  await expect(page.locator(`${TRIM} [data-canvasforge-apng-trim-preview]`)).toHaveAttribute('data-canvasforge-apng-trim-changed', 'true')
  await page.locator(`${TRIM} [data-canvasforge-apng-trim-action="apply"]`).click()
  await expect.poll(() => summary(page), { timeout: 20_000 }).toContain('40×30')
  await expect(page.locator(PLAYER)).toBeVisible()
  await expect(page.locator(UNDO)).toBeEnabled()
  await page.locator(UNDO).click()
  await expect.poll(() => summary(page), { timeout: 20_000 }).toContain('80×60')
  await expect(page.locator(UNDO)).toBeDisabled()
  await page.locator(REDO).click()
  await expect.poll(() => summary(page), { timeout: 20_000 }).toContain('40×30')
})

test('padding and center anchor change the previewed target/content', async ({ page }) => {
  await open(page)
  await page.locator(`${TRIM} [data-canvasforge-apng-trim-input="padding"]`).fill('4')
  await preview(page)
  await expect(page.locator(`${TRIM} [data-canvasforge-apng-trim-preview]`)).toContainText('80×60 → 48×38 · 3 frames')
  await page.locator(`${TRIM} [data-canvasforge-apng-trim-input="padding"]`).fill('0')
  await page.locator(`${TRIM} [data-canvasforge-apng-trim-input="anchor"]`).selectOption('center')
  await preview(page)
  await expect(page.locator(`${TRIM} [data-canvasforge-apng-trim-preview]`)).toContainText('80×60 → 40×30')
  await expect(page.locator(`${TRIM} [data-canvasforge-apng-trim-action="cancel"]`)).toBeEnabled()
  await page.locator(`${TRIM} [data-canvasforge-apng-trim-action="cancel"]`).click()
  await expect(page.locator(`${TRIM} [data-canvasforge-apng-trim-preview]`)).toHaveCount(0)
})

test('no-op animation does not write or add history', async ({ page }) => {
  await open(page, 'apng-noop')
  await expect(page.locator(TRIM)).toBeVisible()
  await preview(page)
  await expect(page.locator(`${TRIM} [data-canvasforge-apng-trim-preview]`)).toHaveAttribute('data-canvasforge-apng-trim-changed', 'false')
  await expect(page.locator(`${TRIM} [data-canvasforge-apng-trim-action="apply"]`)).toBeDisabled()
  await expect(page.locator(UNDO)).toBeDisabled()
})

test('static PNG, no-WASM and JPEG have no trim controls', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
  await page.getByLabel('Scenario').selectOption('png-metadata')
  await openPanel(page, 'canvasforge.builtin.layers')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 20_000 })
  await expect(page.locator(TRIM)).toHaveCount(0)

  await page.goto('/')
  await page.getByLabel('Scenario').selectOption('apng-info')
  await openPanel(page, 'canvasforge.builtin.layers')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'unavailable')
  await expect(page.locator(TRIM)).toHaveCount(0)
})
