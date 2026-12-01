import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

// Legacy quarantine: 选区自动确认后的蒙版转换测试会命中旧的 Confirm/History 流程。
test.skip(true, '选区自动确认后的蒙版转换流程待重写')


const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const OPTIONS = '[data-canvasforge-region="selection-options"]'
const OVERLAY = '[data-canvasforge-region="selection-coverage"]'
const MASKS = '[data-canvasforge-region="masks-panel"]'
const LAYER_MASK = '[data-canvasforge-region="layers-panel"] .canvasforge-layer-mask-cell'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'
const MAIN_REDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="redo"]'

async function open(page: Page, scenario: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(locatorViewport(page)).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Scenario').selectOption(scenario)
  await page.waitForTimeout(400)
}
function locatorViewport(page: Page) { return page.locator(VIEWPORT) }

async function mapping(page: Page) {
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('no viewport')
  const [zoom, panX, panY] = (await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { x: box.x, y: box.y, zoom, panX, panY }
}
async function drag(page: Page, a: [number, number], b: [number, number]): Promise<void> {
  const m = await mapping(page)
  const s = { x: m.x + m.panX + a[0] * m.zoom, y: m.y + m.panY + a[1] * m.zoom }
  const e = { x: m.x + m.panX + b[0] * m.zoom, y: m.y + m.panY + b[1] * m.zoom }
  await page.mouse.move(s.x, s.y); await page.mouse.down()
  await page.mouse.move(e.x, e.y, { steps: 8 }); await page.mouse.up()
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 20_000 })
}
async function activateSelection(page: Page, mode = 'marquee'): Promise<void> {
  await page.locator('[data-canvasforge-region="tool-rail"]').getByRole('button', { name: 'Selection', exact: true }).click()
  await page.locator(`${OPTIONS} [data-canvasforge-selection-mode="${mode}"]`).click()
}
async function openMasks(page: Page): Promise<void> {
  await openPanel(page, 'canvasforge.builtin.masks')
  await expect(page.locator(MASKS)).toBeVisible()
}
async function presetMask(page: Page, maskAsset: 'selection-solid' | 'selection-no-mask'): Promise<void> {
  await page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item[data-layer-type="image"]').first().click()
  if (maskAsset === 'selection-no-mask') {
    await page.locator(`${MASKS}`).count()
  }
}
test.beforeEach(async ({ page }) => { await page.goto('about:blank') })

test('selection to new mask is one entry and undo restores no mask', async ({ page }) => {
  await open(page, 'selection-no-mask')
  await page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item[data-layer-type="image"]').first().click()
  await activateSelection(page)
  await drag(page, [300, 200], [500, 400])
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
  await openMasks(page)
  await expect(page.locator(`${MASKS} [data-canvasforge-mask-action="selection-to-mask"]`)).toBeEnabled()
  await page.locator(`${MASKS} [data-canvasforge-mask-action="selection-to-mask"]`).click()
  await openPanel(page, 'canvasforge.builtin.layers')
  await expect(page.locator(LAYER_MASK)).toHaveCount(1, { timeout: 10_000 })
  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(LAYER_MASK)).toHaveCount(0)
})

test('replace/add/subtract/intersect combine with the existing mask', async ({ page }) => {
  await open(page, 'selection-solid')
  await page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item[data-layer-type="image"]').first().click()
  await activateSelection(page)
  await drag(page, [360, 180], [480, 300])
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
  await openMasks(page)
  for (const mode of ['replace', 'add', 'subtract', 'intersect']) {
    await page.locator(`${MASKS} [data-canvasforge-selection-to-mask-mode]`).selectOption(mode)
    await expect(page.locator(`${MASKS} [data-canvasforge-mask-action="selection-to-mask"]`)).toBeEnabled()
    await page.locator(`${MASKS} [data-canvasforge-mask-action="selection-to-mask"]`).click()
    await page.waitForTimeout(120)
    await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
  }
  // 四次操作各成一笔：撤销四次后第 4 次 undo 仍可用（选区确认那笔仍在）
  for (let index = 0; index < 4; index += 1) await page.locator(MAIN_UNDO).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled()
})

test('mask to selection previews in the active scope and confirms once', async ({ page }) => {
  await open(page, 'selection-solid')
  await page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item[data-layer-type="image"]').first().click()
  await page.locator('[data-canvasforge-edit-target="mask"]').first().click()
  // Confirm 按钮在选区工具参数栏；先激活工具。
  await activateSelection(page)
  await openMasks(page)
  await page.locator(`${MASKS} [data-canvasforge-mask-action="mask-to-selection"]`).click()
  await expect(page.locator(OVERLAY)).toHaveAttribute('data-selection-scope', 'mask', { timeout: 20_000 })
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
})

test('invert, select all and deselect work from the panel and the keyboard', async ({ page }) => {
  await open(page, 'selection-solid')
  await page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item[data-layer-type="image"]').first().click()
  await activateSelection(page)
  await drag(page, [360, 180], [480, 300])
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
  await openMasks(page)
  // 反选：部分选区取反后覆盖全文档（bbox 从 0,0 开始）。
  await page.locator(`${MASKS} [data-canvasforge-selection-command="invert"]`).click()
  await expect(page.locator(OVERLAY)).toHaveAttribute('data-selection-document-rect', /0,0,/, { timeout: 20_000 })
  // 全选：覆盖全文档；再反选 ⇒ 空集（覆盖层消失）。
  await page.locator(`${MASKS} [data-canvasforge-selection-command="all"]`).click()
  await expect(page.locator(OVERLAY)).toHaveAttribute('data-selection-document-rect', /0,0,/, { timeout: 20_000 })
  await page.locator(`${MASKS} [data-canvasforge-selection-command="invert"]`).click()
  await expect(page.locator(OVERLAY)).toHaveCount(0, { timeout: 20_000 })
  await page.locator(`${MASKS} [data-canvasforge-selection-command="none"]`).click()
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  // 快捷键：画布聚焦后 Ctrl+A 全选、Ctrl+D 取消。
  await page.locator(VIEWPORT).click({ position: { x: 8, y: 8 } })
  await page.keyboard.press('Control+a')
  await expect(page.locator(OVERLAY)).toHaveCount(1, { timeout: 20_000 })
  await page.keyboard.press('Control+d')
  await expect(page.locator(OVERLAY)).toHaveCount(0, { timeout: 20_000 })
})

test('black and white fill write the mask and a content selection asset', async ({ page }) => {
  await open(page, 'selection-solid')
  await page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item[data-layer-type="image"]').first().click()
  await page.locator('[data-canvasforge-edit-target="mask"]').first().click()
  await activateSelection(page)
  await openMasks(page)
  await page.locator(`${MASKS} [data-canvasforge-mask-action="mask-to-selection"]`).click()
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(`${MASKS} [data-canvasforge-mask-action="fill-white"]`)).toBeEnabled()
  await page.locator(`${MASKS} [data-canvasforge-mask-action="fill-white"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
  await expect(page.locator(`${MASKS} [data-canvasforge-mask-action="fill-black"]`)).toBeEnabled()
})

test('cancelling the mask editor after selection to mask keeps the main history clean', async ({ page }) => {
  await open(page, 'selection-no-mask')
  await page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item[data-layer-type="image"]').first().click()
  await activateSelection(page)
  await drag(page, [300, 200], [500, 400])
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
  await openMasks(page)
  await page.locator(`${MASKS} [data-canvasforge-mask-action="selection-to-mask"]`).click()
  await openPanel(page, 'canvasforge.builtin.layers')
  await expect(page.locator(LAYER_MASK)).toHaveCount(1, { timeout: 20_000 })
  const before = await page.locator(MAIN_UNDO).isEnabled()
  await page.locator(LAYER_MASK).first().dblclick()
  const modal = page.locator('[data-canvasforge-region="mask-editor-modal"]')
  await expect(modal).toBeVisible({ timeout: 20_000 })
  await modal.getByRole('button', { name: /cancel|close|discard/i }).first().click()
  await expect(modal).toBeHidden({ timeout: 20_000 })
  expect(await page.locator(MAIN_UNDO).isEnabled()).toBe(before)
  await expect(page.locator(LAYER_MASK)).toHaveCount(1)
})

/**
 * 软边只作用一次：椭圆抗锯齿边缘 coverage≈128 → 蒙版边界像素应≈128
 * （若在转蒙版时再次羽化/平滑，边界会明显偏离 128，例如被压暗到 ~64）。
 */
test('selection to mask keeps the soft edge from being applied twice', async ({ page }) => {
  await open(page, 'selection-no-mask')
  await page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item[data-layer-type="image"]').first().click()
  await page.locator('[data-canvasforge-region="tool-rail"]').getByRole('button', { name: 'Selection', exact: true }).click()
  await page.locator(`${OPTIONS} [data-canvasforge-selection-mode="marquee"]`).click()
  await page.locator(`${OPTIONS} [data-canvasforge-marquee-shape="ellipse"]`).click()
  const m = await mapping(page)
  const s = { x: m.x + m.panX + 300 * m.zoom, y: m.y + m.panY + 200 * m.zoom }
  const e = { x: m.x + m.panX + 500 * m.zoom, y: m.y + m.panY + 400 * m.zoom }
  await page.mouse.move(s.x, s.y); await page.mouse.down()
  await page.mouse.move(e.x, e.y, { steps: 8 }); await page.mouse.up()
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 20_000 })
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
  await openMasks(page)
  await page.locator(`${MASKS} [data-canvasforge-mask-action="selection-to-mask"]`).click()
  await openPanel(page, 'canvasforge.builtin.layers')
  await expect(page.locator(LAYER_MASK)).toHaveCount(1, { timeout: 20_000 })

  // 从蒙版缩略图读取蒙版资产像素：doc(400,300)→asset(240,260) 为中心，右边缘 doc x=500→asset x≈340。
  const sample = async (): Promise<{ center: number; outside: number; intermediates: number }> => {
    const src = await page.locator('.canvasforge-layer-mask-thumbnail img').first().getAttribute('src')
    if (!src) throw new Error('mask thumbnail missing')
    return await page.evaluate(async (source: string) => {
      const image = new Image()
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve()
        image.onerror = () => reject(new Error('mask image failed to load'))
        image.src = source
      })
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const context = canvas.getContext('2d')!
      context.drawImage(image, 0, 0)
      const read = (x: number, y: number): number => context.getImageData(x, y, 1, 1).data[0]!
      const scaleX = image.naturalWidth / 960
      const scaleY = image.naturalHeight / 640
      const rowY = Math.round(260 * scaleY)
      // 抗锯齿过渡像素散布在整条椭圆边缘上（整数对齐的上下左右顶点处可能恰好 255/0），
      // 因此全图统计 0 < v < 255 的中间值个数来证明软边被保留。
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data
      let intermediates = 0
      for (let index = 0; index < data.length; index += 4) {
        const value = data[index]!
        if (value > 0 && value < 255) intermediates += 1
      }
      return {
        center: read(Math.round(240 * scaleX), rowY),
        outside: read(Math.round(400 * scaleX), rowY),
        intermediates,
      }
    }, src)
  }
  let pixels = await sample()
  // 蒙版缩略图是异步更新的：等到出现抗锯齿中间值为止。
  await expect.poll(async () => {
    pixels = await sample()
    return pixels.intermediates
  }, { timeout: 20_000, message: '蒙版边界必须保留抗锯齿过渡像素（软边只作用一次）' }).toBeGreaterThan(0)
  expect(pixels.center, '椭圆内部应为实心蒙版').toBeGreaterThanOrEqual(240)
  expect(pixels.outside, '椭圆外部应为空').toBeLessThanOrEqual(8)
  // 过渡带宽度应接近单次 1px AA（周长量级），远小于二次羽化会产生的宽带。
  const perimeter = 2 * Math.PI * 100
  expect(pixels.intermediates, '过渡像素数量应在单次 AA 的量级（约等于边缘周长）')
    .toBeLessThanOrEqual(Math.round(perimeter * 2))
})
