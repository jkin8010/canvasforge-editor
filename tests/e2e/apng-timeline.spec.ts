import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** PLAY-UI-01：APNG 独立面板 + 类剪辑时间轴。 */

const APNG = '[data-canvasforge-region="apng-info"]'
const PLAYER = '[data-canvasforge-apng-player]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
  await page.getByLabel('Scenario').selectOption('apng-info')
  await openPanel(page, 'canvasforge.builtin.layers')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(PLAYER)).toBeVisible({ timeout: 20_000 })
}

async function currentFrame(page: Page): Promise<number> {
  return Number(await page.locator(PLAYER).getAttribute('data-canvasforge-apng-current-frame'))
}

async function currentTime(page: Page): Promise<number> {
  return Number(await page.locator(`${PLAYER} [data-canvasforge-apng-time]`).getAttribute('data-canvasforge-apng-current-time'))
}

test('renders proportional clips, ticks and playhead', async ({ page }) => {
  await open(page)
  const clips = page.locator(`${PLAYER} [data-canvasforge-apng-clip]`)
  await expect(clips).toHaveCount(3)
  await expect(page.locator(`${PLAYER} [data-canvasforge-apng-tick]`)).toHaveCount(5)
  await expect(page.locator(`${PLAYER} [data-canvasforge-apng-playhead]`)).toHaveAttribute('data-canvasforge-apng-playhead-percent', '0')
  const widths = await Promise.all([0, 1, 2].map(async (index) => (await clips.nth(index).boundingBox())?.width ?? 0))
  expect(widths[0]! / widths[1]!).toBeGreaterThan(4)
  expect(widths[0]! / widths[1]!).toBeLessThan(6)
  expect(widths[2]! / widths[1]!).toBeGreaterThan(2)
  expect(widths[2]! / widths[1]!).toBeLessThan(3)
})

test('clip click, timeline scrub and playback move the playhead', async ({ page }) => {
  await open(page)
  const clip2 = page.locator(`${PLAYER} [data-canvasforge-apng-clip="2"]`)
  const cb = await clip2.boundingBox()
  await clip2.click()
  expect(await currentFrame(page)).toBe(2)
  expect(await currentTime(page)).toBe(120)
  const playhead = page.locator(`${PLAYER} [data-canvasforge-apng-playhead]`)
  const afterClip = Number(await playhead.getAttribute('data-canvasforge-apng-playhead-percent'))
  expect(afterClip).toBeGreaterThan(60)

  const timeline = page.locator(`${PLAYER} [data-canvasforge-apng-timeline]`)
  const box = await timeline.boundingBox()
  if (!box) throw new Error('timeline missing')
  // 在轨道上拖动 seek（clip 上的 pointerdown 冒泡到时间轴）。
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height - 3)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height - 3, { steps: 5 })
  await page.mouse.up()
  expect(await currentFrame(page)).toBe(2)
  expect(await currentTime(page)).toBeGreaterThan(150)
  expect(Number(await playhead.getAttribute('data-canvasforge-apng-playhead-percent'))).toBeGreaterThan(85)

  await page.locator(`${PLAYER} [data-canvasforge-apng-action="stop"]`).click()
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="play"]`).click()
  await expect.poll(async () => Number(await playhead.getAttribute('data-canvasforge-apng-playhead-percent')), { timeout: 5_000 }).toBeGreaterThan(0)
  await page.locator(`${PLAYER} [data-canvasforge-apng-action="pause"]`).click()
})

test('panel switcher offers metadata/APNG alongside properties and switching cleans up', async ({ page }) => {
  await open(page)
  await openPanel(page, 'canvasforge.builtin.layers')
  await expect(page.locator(LAYERS)).toBeVisible()
  await expect(page.locator(APNG)).toHaveCount(0)
  const panelIds = await page.locator('[data-canvasforge-dock-rail-item]').evaluateAll((items) => items.map((item) => item.getAttribute('data-canvasforge-dock-rail-item')))
  expect(panelIds).toEqual(expect.arrayContaining(['canvasforge.builtin.properties', 'canvasforge.builtin.image-metadata', 'canvasforge.builtin.apng']))
  await openPanel(page, 'canvasforge.builtin.image-metadata')
  await expect(page.locator('[data-canvasforge-region="png-metadata"]')).toBeVisible()
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(PLAYER)).toBeVisible()
  await expect(page.locator(PLAYER)).toHaveCount(1)
})
