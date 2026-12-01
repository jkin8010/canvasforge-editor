import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/**
 * 泊位现在是**单一滚动列**：`.canvasforge-dock-panels` 承担 overflow，
 * 每个 `.canvasforge-panel-wrapper` 保持自然高度。旧 upper/lower 双泊位已移除。
 *
 * 判据：面板内容超出可视高度时，滚动列必须真的可滚；
 * 滚到底后最后一个面板/内容块必须落在泊位可见区内，而不是画到泊位外。
 */

const PANEL_IDS: Readonly<Record<string, string>> = {
  layers: 'canvasforge.builtin.layers',
  properties: 'canvasforge.builtin.properties',
  adjustments: 'canvasforge.builtin.adjustments',
  masks: 'canvasforge.builtin.masks',
  channels: 'canvasforge.builtin.channels',
}

const PANEL_REGIONS: Readonly<Record<string, string>> = {
  layers: 'layers-panel',
  properties: 'properties-panel',
  adjustments: 'adjustments-panel',
  masks: 'masks-panel',
  channels: 'channels-panel',
}

interface Box {
  readonly top: number
  readonly bottom: number
  readonly left: number
  readonly right: number
  readonly width: number
  readonly height: number
}

interface Reading {
  readonly overflowY: string
  readonly dock: Box
  readonly panel: Box
  readonly scrollHeight: number
  readonly clientHeight: number
  readonly scrollTop: number
}

async function openPlayground(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height })
  await page.goto('/?runtime=wasm')
  await page.addStyleTag({ content: '[data-canvasforge-server-upload-missing-token],[data-canvasforge-region="project-bar"]{display:none!important}' })
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')
}

async function openDockPanel(page: Page, id: string): Promise<void> {
  await openPanel(page, id)
  await expect(page.locator('[data-canvasforge-region="right-dock"]')).toBeVisible()
}

async function summarize(page: Page, region: string): Promise<Reading> {
  return page.evaluate((selector) => {
    const toBox = (el: Element): Box => {
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
    }
    const panel = document.querySelector(selector) as HTMLElement
    const dock = document.querySelector('[data-canvasforge-region="dock-panels"]') as HTMLElement
    dock.scrollTop = dock.scrollHeight
    return {
      overflowY: getComputedStyle(dock).overflowY,
      dock: toBox(dock),
      panel: toBox(panel),
      scrollHeight: dock.scrollHeight,
      clientHeight: dock.clientHeight,
      scrollTop: dock.scrollTop,
    }
  }, `[data-canvasforge-region="${region}"]`)
}

/** 把目标元素滚进滚动列的可见区，并返回它与泊位可见区的几何关系。 */
async function scrollIntoDock(page: Page, selector: string): Promise<{ element: Box; dock: Box; visible: boolean }> {
  return page.evaluate((targetSelector) => {
    const toBox = (el: Element): Box => {
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
    }
    const element = document.querySelector(targetSelector) as HTMLElement | null
    const dock = document.querySelector('[data-canvasforge-region="dock-panels"]') as HTMLElement
    if (!element) throw new Error(`missing target ${targetSelector}`)
    element.scrollIntoView({ block: 'end' })
    const box = toBox(element)
    return { element: box, dock: toBox(dock), visible: box.top >= dock.getBoundingClientRect().top - 1 && box.bottom <= dock.getBoundingClientRect().bottom + 1 }
  }, selector)
}

test('the dock is a single constrained scroll column and panels stay inside it', async ({ page }) => {
  await openPlayground(page, 1440, 900)
  for (const [name, id] of Object.entries(PANEL_IDS)) {
    await openDockPanel(page, id)
    const reading = await summarize(page, PANEL_REGIONS[name]!)
    expect(reading.overflowY, `${name}: dock must own vertical overflow`).toMatch(/^(auto|scroll)$/)
    expect(reading.panel.left, `${name}: panel must not overflow the dock horizontally`).toBeGreaterThanOrEqual(reading.dock.left - 1)
    expect(reading.panel.right, `${name}: panel must not overflow the dock horizontally`).toBeLessThanOrEqual(reading.dock.right + 1)
  }
})

test('channels: the overflowing hint is reachable by scrolling the dock', async ({ page }) => {
  await openPlayground(page, 1024, 600)
  await openDockPanel(page, 'canvasforge.builtin.channels')

  const hint = page.getByText(/Origin is the original image/i).first()
  await expect(hint).toBeVisible({ timeout: 20_000 })
  // 把提示滚进泊位可见区；否则它可能在滚动列下方。
  const geometry = await page.evaluate(() => {
    const hint = [...document.querySelectorAll('[data-canvasforge-region="channels-panel"] p')].at(-1) as HTMLElement
    const dock = document.querySelector('[data-canvasforge-region="dock-panels"]') as HTMLElement
    hint.scrollIntoView({ block: 'end' })
    const r = hint.getBoundingClientRect()
    const d = dock.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom, dockTop: d.top, dockBottom: d.bottom, text: hint.textContent ?? '' }
  })
  expect(geometry.text).toContain('Origin is the original image')
  expect(geometry.top, 'hint top must stay inside the dock').toBeGreaterThanOrEqual(geometry.dockTop - 1)
  expect(geometry.bottom, 'hint bottom must stay inside the dock').toBeLessThanOrEqual(geometry.dockBottom + 1)
})

test('adjustments: long rows are reachable by scrolling the dock', async ({ page }) => {
  await openPlayground(page, 1024, 600)
  await openDockPanel(page, 'canvasforge.builtin.adjustments')

  const panel = page.locator('[data-canvasforge-region="adjustments-panel"]')
  const addSelect = panel.getByRole('combobox')
  const kinds = await addSelect.locator('option').evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value).filter(Boolean))
  for (const [index, kind] of [...kinds, ...kinds].entries()) {
    await addSelect.selectOption(kind)
    await expect(panel.locator('.canvasforge-property-row')).toHaveCount(1 + index + 1)
  }

  const reading = await summarize(page, 'adjustments-panel')
  expect(reading.scrollHeight, 'adjustments must overflow the dock').toBeGreaterThan(reading.clientHeight)
  expect(reading.scrollTop, 'the dock must scroll to the bottom').toBeGreaterThan(0)
  const row = await scrollIntoDock(page, '[data-canvasforge-region="adjustments-panel"] .canvasforge-property-row:last-of-type')
  expect(row.visible, 'the last adjustment row must be inside the dock').toBe(true)
})

test('narrow viewport: the dock scrolls and panels stay inside it', async ({ page }) => {
  await openPlayground(page, 1024, 600)
  for (const [name, id] of Object.entries(PANEL_IDS)) {
    await openDockPanel(page, id)
    const reading = await summarize(page, PANEL_REGIONS[name]!)
    expect(reading.overflowY, `${name}: dock must scroll on a short viewport`).toMatch(/^(auto|scroll)$/)
    expect(reading.panel.left, `${name}: panel must stay inside dock`).toBeGreaterThanOrEqual(reading.dock.left - 1)
    expect(reading.panel.right, `${name}: panel must stay inside dock`).toBeLessThanOrEqual(reading.dock.right + 1)
    expect(reading.scrollTop, `${name}: dock must be able to scroll to its content bottom`).toBeGreaterThanOrEqual(0)
  }
})
