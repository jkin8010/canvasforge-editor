import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** E5-PNGMETA-01：PNG 元信息面板 / Trim 保真 / 坏 CRC / 无 wasm 禁用。 */

const MODAL = '[data-canvasforge-region="mask-editor-modal"]'
const PANEL = '[data-canvasforge-region="png-metadata"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const PROPERTIES = '[data-canvasforge-region="properties-panel"]'
const TRIM_ITEM = '[data-canvasforge-layer-action="trim-transparent"]'
const TRIM_NOTICE = '[data-canvasforge-layer-trim-notice]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="undo"]'

async function openPlayground(page: Page, query = '/?runtime=wasm'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-region="canvas-viewport"]')).toBeVisible()
  if (query.includes('runtime=wasm')) await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
}

async function selectScenario(page: Page, scenario: string): Promise<void> {
  await page.getByLabel('Scenario').selectOption(scenario)
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`).first()).toBeVisible({ timeout: 20_000 })
}

async function selectLayer(page: Page): Promise<void> {
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.image-metadata')
}

async function panelReady(page: Page): Promise<void> {
  await expect(page.locator(PANEL)).toHaveAttribute('data-png-metadata-state', 'ready', { timeout: 20_000 })
}

async function rowValues(page: Page): Promise<{ text: string; gamma: string; phys: string; crc: string }> {
  const text = await page.locator(`${PANEL} [data-png-metadata-text]`).first().innerText().catch(() => '')
  const gamma = await page.locator(`${PANEL} [data-png-metadata-row="gamma"] code`).innerText().catch(() => '')
  const phys = await page.locator(`${PANEL} [data-png-metadata-row="phys"] code`).innerText().catch(() => '')
  const crc = await page.locator(`${PANEL} [data-png-metadata-row="crc"] code`).innerText().catch(() => '')
  return { text, gamma, phys, crc }
}

async function trimLayer(page: Page): Promise<void> {
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click({ button: 'right' })
  await expect(page.locator(TRIM_ITEM)).toBeEnabled()
  await page.locator(TRIM_ITEM).click()
  await expect(page.locator(TRIM_NOTICE)).toHaveAttribute('data-canvasforge-layer-trim-notice', 'ok', { timeout: 30_000 })
}

async function layerWidth(page: Page): Promise<number> {
  const size = await page.locator(`${PANEL} [data-image-metadata-layer-size]`).getAttribute('data-image-metadata-layer-size')
  return Number((size ?? '0x0').split('x')[0])
}

test('metadata panel shows tEXt/gAMA/pHYs and valid CRC', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'png-metadata')
  await selectLayer(page)
  await panelReady(page)
  await expect(page.locator(PANEL)).toHaveAttribute('data-png-metadata-crc', 'valid')
  const values = await rowValues(page)
  expect(values.text).toContain('Author: CanvasForge')
  expect(values.gamma).toBe('0.45455')
  expect(values.phys).toContain('2835 × 2835')
  expect(values.crc).toBe('valid')
  await expect(page.locator(`${PANEL} [data-png-metadata-row="dimensions"] code`)).toHaveText('120 × 100')
})

test('trim preserves PNG metadata and undo restores the original layer', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'png-metadata')
  await selectLayer(page)
  await panelReady(page)
  const before = await rowValues(page)
  await trimLayer(page)
  await expect.poll(() => layerWidth(page)).toBe(60)
  await panelReady(page)
  const after = await rowValues(page)
  expect(after.text).toContain('Author: CanvasForge')
  expect(after.gamma).toBe(before.gamma)
  expect(after.phys).toBe(before.phys)
  expect(after.crc).toBe('valid')
  await page.locator(UNDO).click()
  await expect.poll(() => layerWidth(page)).toBe(120)
  await panelReady(page)
  const restored = await rowValues(page)
  expect(restored.text).toContain('Author: CanvasForge')
})

test('switching layers/scenarios refreshes the panel without stale metadata', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'png-metadata')
  await selectLayer(page)
  await panelReady(page)
  await expect(page.locator(`${PANEL} [data-png-metadata-text]`)).toHaveCount(1)
  await selectScenario(page, 'cutout')
  await selectLayer(page)
  await expect(page.locator(`${PANEL} [data-png-metadata-text]`)).toHaveCount(0, { timeout: 20_000 })
  await selectScenario(page, 'png-metadata')
  await selectLayer(page)
  await panelReady(page)
  await expect(page.locator(`${PANEL} [data-png-metadata-text]`).first()).toContainText('Author: CanvasForge')
})

test('bad CRC PNG shows the structured CRC error', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'png-metadata-bad-crc')
  await selectLayer(page)
  await expect(page.locator(PANEL)).toHaveAttribute('data-png-metadata-state', 'error', { timeout: 20_000 })
  await expect(page.locator(PANEL)).toHaveAttribute('data-png-metadata-error', 'CRC_MISMATCH')
})

test('without Rust/WASM the metadata panel is unavailable', async ({ page }) => {
  await openPlayground(page, '/')
  await selectScenario(page, 'png-metadata')
  await selectLayer(page)
  await expect(page.locator(PANEL)).toHaveAttribute('data-png-metadata-state', 'unavailable')
  await expect(page.locator(`${PANEL} [data-png-metadata-unavailable]`)).toBeVisible()
})
