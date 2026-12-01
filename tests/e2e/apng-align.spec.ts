import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** APNG-D73-01：参考帧固定锚点对齐（预览/应用/Undo/越界）。 */

const APNG = '[data-canvasforge-region="apng-info"]'
const ALIGN = '[data-canvasforge-region="apng-align"]'
const PLAYER = '[data-canvasforge-apng-player]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="undo"]'
const REDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="redo"]'

async function open(page: Page, scenario = 'apng-info', query = '/?runtime=wasm', expectPlayer = true): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  if (query.includes('runtime=wasm')) await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
  await page.getByLabel('Scenario').selectOption(scenario)
  await openPanel(page, 'canvasforge.builtin.layers')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await page.waitForTimeout(300)
  const tabButton = page.locator('[data-canvasforge-apng-tab="align"]')
  if (await tabButton.count() > 0) await tabButton.click()
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 20_000 })
  if (expectPlayer) await expect(page.locator(PLAYER)).toBeVisible({ timeout: 20_000 })
}

async function summary(page: Page): Promise<string> {
  return page.locator(`${APNG} [data-canvasforge-apng-summary-text]`).innerText()
}

test('previews and applies reference alignment as one history entry with Undo/Redo', async ({ page }) => {
  await open(page)
  await expect(page.locator(ALIGN)).toBeVisible()
  await expect(page.locator('[data-canvasforge-apng-align-reference]')).toHaveValue('0')
  await page.locator('[data-canvasforge-apng-align-preview]').click()
  await expect(page.locator('[data-canvasforge-apng-align-status]')).toContainText('Canvas 80×60 → 40×30 · 3 frames · reference #0', { timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-apng-align-status]')).toHaveAttribute('data-canvasforge-apng-align-changed', 'true')
  await page.locator('[data-canvasforge-apng-align-apply]').click()
  await expect.poll(() => summary(page), { timeout: 20_000 }).toContain('40×30')
  await expect(page.locator(PLAYER)).toBeVisible()
  await expect(page.locator(UNDO)).toBeEnabled()
  await page.locator(UNDO).click()
  await expect.poll(() => summary(page), { timeout: 20_000 }).toContain('80×60')
  await expect(page.locator(UNDO)).toBeDisabled()
  await page.locator(REDO).click()
  await expect.poll(() => summary(page), { timeout: 20_000 }).toContain('40×30')
})

test('center anchor and out-of-range reference are handled without writes', async ({ page }) => {
  await open(page)
  await page.locator('[data-canvasforge-apng-align-anchor]').selectOption('center')
  await page.locator('[data-canvasforge-apng-align-preview]').click()
  await expect(page.locator('[data-canvasforge-apng-align-status]')).toHaveAttribute('data-canvasforge-apng-align-changed', 'true', { timeout: 20_000 })
  await page.locator('[data-canvasforge-apng-align-cancel]').click()
  await expect(page.locator('[data-canvasforge-apng-align-status]')).toHaveCount(0)
  await expect(page.locator(UNDO)).toBeDisabled()

  await page.locator('[data-canvasforge-apng-align-reference]').fill('99')
  await expect(page.locator('[data-canvasforge-apng-align-preview]')).toBeDisabled()
  await expect(page.locator('[data-canvasforge-apng-align-apply]')).toBeDisabled()
  await page.locator('[data-canvasforge-apng-align-reference]').fill('2')
  await page.locator('[data-canvasforge-apng-align-preview]').click()
  await expect(page.locator('[data-canvasforge-apng-align-status]')).toContainText('reference #2', { timeout: 20_000 })
  await expect(page.locator(UNDO)).toBeDisabled()
})

test('no-op animation disables apply and non-APNG/no-WASM has no align controls', async ({ page }) => {
  await open(page, 'apng-noop')
  await expect(page.locator(ALIGN)).toBeVisible()
  await page.locator('[data-canvasforge-apng-align-preview]').click()
  await expect(page.locator('[data-canvasforge-apng-align-status]')).toHaveAttribute('data-canvasforge-apng-align-changed', 'false', { timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-apng-align-apply]')).toBeDisabled()
  await expect(page.locator(UNDO)).toBeDisabled()

  await open(page, 'png-metadata', '/?runtime=wasm', false)
  await expect(page.locator(ALIGN)).toHaveCount(0)
})

test('preserve-motion applies one global delta and keeps motion; centroid suggestion fills target', async ({ page }) => {
  await open(page)
  await page.locator('[data-canvasforge-apng-align-mode]').selectOption('preserve-motion')
  await expect(page.locator('[data-canvasforge-apng-align-hint]')).toContainText('relative motion')
  await page.locator('[data-canvasforge-apng-align-preview]').click()
  await expect(page.locator('[data-canvasforge-apng-align-status]')).toContainText('preserve-motion · target 10,10 · Δ 0,0', { timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-apng-align-suggest]')).toBeEnabled()
  await page.locator('[data-canvasforge-apng-align-suggest]').click()
  await expect(page.locator('[data-canvasforge-apng-align-target-x]')).toHaveValue('29')
  await expect(page.locator('[data-canvasforge-apng-align-target-y]')).toHaveValue('24')
  await page.locator('[data-canvasforge-apng-align-preview]').click()
  await expect(page.locator('[data-canvasforge-apng-align-status]')).toContainText('target 29,24 · Δ 19,14 · centroid 29,24', { timeout: 20_000 })
  await page.locator('[data-canvasforge-apng-align-apply]').click()
  await expect.poll(() => summary(page), { timeout: 20_000 }).toContain('40×30')
  await expect(page.locator(UNDO)).toBeEnabled()
  await page.locator(UNDO).click()
  await expect.poll(() => summary(page), { timeout: 20_000 }).toContain('80×60')
})

test('fixed-anchor custom target applies and invalid target disables preview without history', async ({ page }) => {
  await open(page)
  await page.locator('[data-canvasforge-apng-align-target-x]').fill('10')
  await page.locator('[data-canvasforge-apng-align-target-y]').fill('10')
  await page.locator('[data-canvasforge-apng-align-preview]').click()
  await expect(page.locator('[data-canvasforge-apng-align-status]')).toContainText('fixed-anchor · target 10,10', { timeout: 20_000 })
  await page.locator('[data-canvasforge-apng-align-apply]').click()
  await expect(page.locator(UNDO)).toBeEnabled()
  await expect.poll(() => summary(page), { timeout: 20_000 }).toContain('40×30')
  await page.locator(UNDO).click()
  await expect.poll(() => summary(page), { timeout: 20_000 }).toContain('80×60')

  await page.locator('[data-canvasforge-apng-align-target-x]').fill('999')
  await expect(page.locator('[data-canvasforge-apng-align-target-error]')).toBeVisible()
  await expect(page.locator('[data-canvasforge-apng-align-preview]')).toBeDisabled()
  await expect(page.locator('[data-canvasforge-apng-align-apply]')).toBeDisabled()
  await expect(page.locator(UNDO)).toBeDisabled()
})
