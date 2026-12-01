import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** E6-APNG-02：APNG 帧画廊 / 播放 / 倍速 / 步进 / 定位。 */

const PANEL = '[data-canvasforge-region="png-metadata"]'
const APNG = '[data-canvasforge-region="apng-info"]'
const PLAYER = '[data-canvasforge-apng-player]'
const STAGE = '[data-canvasforge-apng-stage]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const PROPERTIES = '[data-canvasforge-region="properties-panel"]'
const DIRTY = '[data-canvasforge-project-dirty]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="undo"]'

async function open(page: Page, query = '/?runtime=wasm'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-region="canvas-viewport"]')).toBeVisible()
  if (query.includes('runtime=wasm')) await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
}

async function openApng(page: Page): Promise<void> {
  await page.getByLabel('Scenario').selectOption('apng-info')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 20_000 })
  await expect(page.locator(PLAYER)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(`${PLAYER} [data-canvasforge-apng-thumb]`)).toHaveCount(3)
}

async function currentFrame(page: Page): Promise<number> {
  return Number(await page.locator(PLAYER).getAttribute('data-canvasforge-apng-current-frame'))
}

async function currentTime(page: Page): Promise<number> {
  return Number(await page.locator(`${PLAYER} [data-canvasforge-apng-time]`).getAttribute('data-canvasforge-apng-current-time'))
}

async function seek(page: Page, value: number): Promise<void> {
  await page.locator(`${PLAYER} [data-canvasforge-apng-seek]`).evaluate((element, next) => {
    const input = element as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, String(next))
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
}

test('shows stage + 3 thumbnails at frame 0 and advances while playing', async ({ page }) => {
  await open(page)
  await openApng(page)
  await expect(page.locator(STAGE)).toHaveAttribute('data-canvasforge-apng-current-frame', '0')
  expect(await currentFrame(page)).toBe(0)
  expect(await currentTime(page)).toBe(0)
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="play"]`).click()
  await expect.poll(async () => currentFrame(page), { timeout: 5_000 }).not.toBe(0)
  expect(await currentTime(page)).toBeGreaterThan(0)
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="pause"]`).click()
  const pausedFrame = await currentFrame(page)
  const pausedTime = await currentTime(page)
  await page.waitForTimeout(300)
  expect(await currentFrame(page)).toBe(pausedFrame)
  expect(await currentTime(page)).toBe(pausedTime)
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="stop"]`).click()
  expect(await currentFrame(page)).toBe(0)
  expect(await currentTime(page)).toBe(0)
})

test('supports speed selection, prev/next, seek and gallery navigation', async ({ page }) => {
  await open(page)
  await openApng(page)
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="next"]`).click()
  expect(await currentFrame(page)).toBe(1)
  expect(await currentTime(page)).toBe(100)
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="next"]`).click()
  expect(await currentFrame(page)).toBe(2)
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="prev"]`).click()
  expect(await currentFrame(page)).toBe(1)
  await seek(page, 125)
  expect(await currentFrame(page)).toBe(2)
  expect(await currentTime(page)).toBe(125)
  await page.locator(`${PLAYER} [data-canvasforge-apng-thumb="1"]`).click()
  expect(await currentFrame(page)).toBe(1)
  expect(await currentTime(page)).toBe(100)
  // 同一墙钟时间下 2× 的时间轴推进量应大于 0.5×。
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="stop"]`).click()
  await page.locator(`${PLAYER} [data-canvasforge-apng-speed]`).selectOption('0.5')
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="play"]`).click()
  await page.waitForTimeout(80)
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="pause"]`).click()
  const halfSpeedTime = await currentTime(page)
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="stop"]`).click()
  await page.locator(`${PLAYER} [data-canvasforge-apng-speed]`).selectOption('2')
  await expect(page.locator(`${PLAYER} [data-canvasforge-apng-speed]`)).toHaveValue('2')
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="play"]`).click()
  await page.waitForTimeout(80)
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="pause"]`).click()
  const doubleSpeedTime = await currentTime(page)
  expect(doubleSpeedTime).toBeGreaterThan(halfSpeedTime)
})

test('playback does not dirty the document or add history', async ({ page }) => {
  await open(page)
  await openApng(page)
  await expect(page.locator(DIRTY)).toHaveAttribute('data-canvasforge-project-dirty', 'false')
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="play"]`).click()
  await page.waitForTimeout(200)
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="pause"]`).click()
  expect(await page.locator(DIRTY).getAttribute('data-canvasforge-project-dirty')).toBe('false')
  await expect(page.locator(UNDO)).toBeDisabled()
})

test('switching scenario while playing stops the player without residue', async ({ page }) => {
  await open(page)
  await openApng(page)
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="play"]`).click()
  await page.getByLabel('Scenario').selectOption('png-metadata')
  await openPanel(page, 'canvasforge.builtin.layers')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 20_000 })
  await expect(page.locator(PLAYER)).toHaveCount(0)
  await expect(page.locator(`${APNG} [data-canvasforge-apng-frame]`)).toHaveCount(0)
  await expect(page.locator(DIRTY)).toHaveAttribute('data-canvasforge-project-dirty', 'false')
})

test('static PNG and no-WASM runs have no player', async ({ page }) => {
  await open(page)
  await page.getByLabel('Scenario').selectOption('png-metadata')
  await openPanel(page, 'canvasforge.builtin.layers')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 20_000 })
  await expect(page.locator(PLAYER)).toHaveCount(0)

  await open(page, '/')
  await page.getByLabel('Scenario').selectOption('apng-info')
  await openPanel(page, 'canvasforge.builtin.layers')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'unavailable')
  await expect(page.locator(PLAYER)).toHaveCount(0)
})
