import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** EDGE-REFINE-02：Edge Confirm 后 Save mask 串行两笔主 History + 可重试去色边。 */

const MODAL = '[data-canvasforge-region="mask-editor-modal"]'
const MAIN_MASKS = 'xpath=//*[@data-canvasforge-region="masks-panel"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'
const FLAG = '__CANVASFORGE_ALLOW_PROCESSOR_FAILURE_INJECTION__'
const INJECTION = '__canvasforgeProcessorFailureInjection'

async function openMaskEditor(page: Page, inject = false): Promise<ReturnType<Page['locator']>> {
  await page.setViewportSize({ width: 1440, height: 900 })
  if (inject) await page.addInitScript((flag: string) => { (globalThis as unknown as Record<string, unknown>)[flag] = true }, FLAG)
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Scenario').selectOption('edge-refine')
  await page.waitForTimeout(500)
  await openPanel(page, 'canvasforge.builtin.masks')
  const mainLayers = page.locator('xpath=//*[@data-canvasforge-region="layers-panel"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]')
  await mainLayers.locator('.canvasforge-layer-mask-cell').dblclick()
  const modal = page.locator(MODAL)
  await expect(modal).toBeVisible({ timeout: 20_000 })
  await modal.locator('[data-tool-id="canvasforge.builtin.edge-refine"]').click()
  return modal
}

async function mapping(page: Page): Promise<{ rect: { x: number; y: number }; zoom: number; panX: number; panY: number }> {
  const viewport = page.locator(`${MODAL} [data-canvasforge-region="canvas-viewport"]`)
  const box = await viewport.boundingBox()
  const transform = await viewport.getAttribute('data-canvasforge-viewport')
  if (!box || !transform) throw new Error('Mask Editor mapping unavailable')
  const [zoom, panX, panY] = transform.split(',').map(Number) as [number, number, number]
  return { rect: { x: box.x, y: box.y }, zoom, panX, panY }
}

async function draw(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const m = await mapping(page)
  const a = { x: m.rect.x + m.panX + from.x * m.zoom, y: m.rect.y + m.panY + from.y * m.zoom }
  const b = { x: m.rect.x + m.panX + to.x * m.zoom, y: m.rect.y + m.panY + to.y * m.zoom }
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(200)
}

async function preparePreview(page: Page, modal: ReturnType<Page['locator']>): Promise<void> {
  await draw(page, { x: 300, y: 350 }, { x: 330, y: 350 })
  await page.locator('[data-canvasforge-brush-kind="background"]').click()
  await draw(page, { x: 500, y: 350 }, { x: 530, y: 350 })
  // Edge Refine 现在即时写子文档，没有单独的 Confirm。
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true', { timeout: 30_000 })
}

async function maskAsset(page: Page): Promise<string | null> {
  return page.locator(MAIN_MASKS).getAttribute('data-mask-asset-id')
}

async function armFailure(page: Page): Promise<void> {
  await page.evaluate(({ globalKey }) => {
    const hook = (globalThis as unknown as Record<string, { arm(rule: unknown): void }>)[globalKey]
    if (!hook) throw new Error('processor failure injection hook missing')
    hook.arm({ kind: 'decontaminate-color', error: new Error('injected decontaminate failure') })
  }, { globalKey: INJECTION })
}

test('Save mask writes Mask and optional decontaminate as two independent main-history entries', async ({ page }) => {
  const modal = await openMaskEditor(page)
  const initialMask = await maskAsset(page)
  await preparePreview(page, modal)
  await page.locator('[data-canvasforge-edge-decontaminate]').check()
  await page.locator('[data-canvasforge-edge-decontaminate-color]').evaluate((element) => {
    const input = element as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, '#00ff00')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await modal.locator('[data-canvasforge-action="mask-editor-save"]').click()
  await expect(page.locator(MODAL)).toHaveCount(0, { timeout: 30_000 })
  const savedMask = await maskAsset(page)
  expect(savedMask).not.toBe(initialMask)

  await expect(page.locator(MAIN_UNDO)).toBeEnabled()
  await page.locator(MAIN_UNDO).click()
  await page.waitForTimeout(1500)
  // Undo #1 reverts only the decontaminate source asset; the saved Mask asset is untouched.
  expect(await maskAsset(page)).toBe(savedMask)
  await expect(page.locator(MAIN_UNDO)).toBeEnabled()
  await page.locator(MAIN_UNDO).click()
  await page.waitForTimeout(1500)
  // Undo #2 reverts the Mask save back to the pre-editor Mask.
  expect(await maskAsset(page)).toBe(initialMask)
})

test('S2 failure keeps the saved Mask, shows the error and retry succeeds with only the second write', async ({ page }) => {
  const modal = await openMaskEditor(page, true)
  const initialMask = await maskAsset(page)
  await preparePreview(page, modal)
  await page.locator('[data-canvasforge-edge-decontaminate]').check()
  await armFailure(page)
  await modal.locator('[data-canvasforge-action="mask-editor-save"]').click()
  await expect(modal.locator('[data-canvasforge-edge-decontaminate-error]')).toBeVisible({ timeout: 20_000 })
  await expect(modal).toBeVisible()
  await expect(modal.locator('[data-canvasforge-action="mask-editor-save"]')).toBeDisabled()
  const savedMask = await maskAsset(page)
  expect(savedMask).not.toBe(initialMask)

  await expect(modal.locator('[data-canvasforge-action="mask-editor-retry-decontaminate"]')).toBeVisible()
  await modal.locator('[data-canvasforge-action="mask-editor-retry-decontaminate"]').click()
  await expect(page.locator(MODAL)).toHaveCount(0, { timeout: 30_000 })
  expect(await maskAsset(page)).toBe(savedMask)
  await expect(page.locator(MAIN_UNDO)).toBeEnabled()
  await page.locator(MAIN_UNDO).click()
  await page.waitForTimeout(1500)
  expect(await maskAsset(page)).toBe(savedMask)
  await page.locator(MAIN_UNDO).click()
  await page.waitForTimeout(1500)
  expect(await maskAsset(page)).toBe(initialMask)
})

test('Cancel before Save writes neither Mask nor decontaminate', async ({ page }) => {
  const modal = await openMaskEditor(page)
  const initialMask = await maskAsset(page)
  await preparePreview(page, modal)
  await page.locator('[data-canvasforge-edge-decontaminate]').check()
  await modal.locator('[data-canvasforge-action="mask-editor-discard"]').click()
  await expect(page.locator(MODAL)).toHaveCount(0)
  expect(await maskAsset(page)).toBe(initialMask)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})
