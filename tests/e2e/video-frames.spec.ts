import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** VIDEO-03：APNG 帧选择 / 当前帧导出 PNG / 作为新图层。 */

const APNG = '[data-canvasforge-region="apng-info"]'
const PLAYER = '[data-canvasforge-apng-player]'
const STAGE = '[data-canvasforge-apng-stage]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const DIRTY = '[data-canvasforge-project-dirty]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="undo"]'
const REDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="redo"]'

async function open(page: Page, query = '/?runtime=wasm'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  if (query.includes('runtime=wasm')) await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
}

async function openApng(page: Page): Promise<void> {
  await page.getByLabel('Scenario').selectOption('apng-info')
  await openPanel(page, 'canvasforge.builtin.layers')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 20_000 })
  await expect(page.locator(`${PLAYER} [data-canvasforge-apng-thumb]`)).toHaveCount(3)
}

async function currentFrame(page: Page): Promise<number> {
  return Number(await page.locator(PLAYER).getAttribute('data-canvasforge-apng-current-frame'))
}

async function selectedFrame(page: Page): Promise<number> {
  return Number(await page.locator(APNG).getAttribute('data-canvasforge-apng-selected-frame'))
}

test('clicking a clip selects and shows that frame; playback follows the current frame', async ({ page }) => {
  await open(page)
  await openApng(page)
  await expect(page.locator(`${PLAYER} [data-canvasforge-apng-clip="2"]`)).toHaveAttribute('data-selected', 'false')
  await page.locator(`${PLAYER} [data-canvasforge-apng-clip="2"]`).click()
  expect(await selectedFrame(page)).toBe(2)
  expect(await currentFrame(page)).toBe(2)
  await expect(page.locator(STAGE)).toHaveAttribute('data-canvasforge-apng-current-frame', '2')
  await expect(page.locator(`${PLAYER} [data-canvasforge-apng-clip="2"]`)).toHaveAttribute('data-selected', 'true')
  await expect(page.locator(`${PLAYER} [data-canvasforge-apng-time]`)).toContainText('120')

  await page.locator(`${PLAYER} [data-canvasforge-apng-action="play"]`).click()
  await expect.poll(async () => selectedFrame(page), { timeout: 5_000 }).toBe(await currentFrame(page))
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="pause"]`).click()
  expect(await selectedFrame(page)).toBe(await currentFrame(page))
})

test('exports the selected frame as a PNG without document writes', async ({ page }) => {
  await open(page)
  await openApng(page)
  await page.locator(`${PLAYER} [data-canvasforge-apng-clip="2"]`).click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-canvasforge-apng-frame-action="export-png"]').click(),
  ])
  expect(download.suggestedFilename()).toMatch(/-frame-2\.png$/)
  const path = await download.path()
  if (!path) throw new Error('download path missing')
  const bytes = await readFile(path)
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  expect(bytes.readUInt32BE(16)).toBe(80)
  expect(bytes.readUInt32BE(20)).toBe(60)
  await expect(page.locator('[data-canvasforge-apng-frame-status]')).toContainText('Downloaded frame 2')
  await expect(page.locator(DIRTY)).toHaveAttribute('data-canvasforge-project-dirty', 'false')
  await expect(page.locator(UNDO)).toBeDisabled()
})

test('uses the selected frame as a new layer with exactly one history entry', async ({ page }) => {
  await open(page)
  await openApng(page)
  await page.locator(`${PLAYER} [data-canvasforge-apng-clip="1"]`).click()
  await page.locator('[data-canvasforge-apng-frame-action="use-as-layer"]').click()
  await openPanel(page, 'canvasforge.builtin.layers')
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(2)
  await expect(page.locator(UNDO)).toBeEnabled()
  await page.locator(UNDO).click()
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(1)
  await page.locator(REDO).click()
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(2)

  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-summary', 'static')
  await expect(page.locator(PLAYER)).toHaveCount(0)

  await openPanel(page, 'canvasforge.builtin.layers')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(`${PLAYER} [data-canvasforge-apng-thumb]`)).toHaveCount(3)
})

test('clears frame selection on scenario change and hides frame actions for static PNGs', async ({ page }) => {
  await open(page)
  await openApng(page)
  await page.locator(`${PLAYER} [data-canvasforge-apng-clip="2"]`).click()
  expect(await selectedFrame(page)).toBe(2)
  await page.getByLabel('Scenario').selectOption('png-metadata')
  await openPanel(page, 'canvasforge.builtin.layers')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 20_000 })
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-summary', 'static')
  await expect(page.locator(APNG)).not.toHaveAttribute('data-canvasforge-apng-selected-frame', /.*/)
  await expect(page.locator('[data-canvasforge-apng-frame-actions]')).toHaveCount(0)
})

test('static PNG and no-WASM hide frame actions', async ({ page }) => {
  await open(page, '/')
  await page.getByLabel('Scenario').selectOption('apng-info')
  await openPanel(page, 'canvasforge.builtin.layers')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'unavailable', { timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-apng-frame-actions]')).toHaveCount(0)
})
