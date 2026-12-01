import { expect, test, type Page } from '@playwright/test'


/**
 * FIX-SHORTCUT / FIX-CONTEXT-MENU 回归：
 * - 选区快捷键在"非文本控件"聚焦时也必须生效（用户切完场景/泊位后焦点常在 select 上），
 *   且必须 preventDefault（否则 Cmd/Ctrl+D 被浏览器抢成"添加收藏"）；
 * - 文本录入控件聚焦时不得劫持 Ctrl+A（但 Cmd/Ctrl+D 仍要拦住浏览器收藏）；
 * - Layers 右键菜单的"蒙版转选区"必须走命令路径产生**预览草稿**（画布出现覆盖层）。
 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const OPTIONS = '[data-canvasforge-region="selection-options"]'
const OVERLAY = '[data-canvasforge-region="selection-coverage"]'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'

async function open(page: Page, scenario: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Scenario').selectOption(scenario)
  await page.waitForTimeout(400)
}

async function activateSelection(page: Page): Promise<void> {
  await page.locator('[data-canvasforge-region="tool-rail"]').getByRole('button', { name: 'Selection', exact: true }).click()
  await page.locator(`${OPTIONS} [data-canvasforge-selection-mode="marquee"]`).click()
}

async function drag(page: Page, a: [number, number], b: [number, number]): Promise<void> {
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('no viewport')
  const [zoom, panX, panY] = (await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  const from = { x: box.x + panX + a[0] * zoom, y: box.y + panY + a[1] * zoom }
  const to = { x: box.x + panX + b[0] * zoom, y: box.y + panY + b[1] * zoom }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.up()
}

async function recordPrevented(page: Page): Promise<void> {
  await page.evaluate(() => {
    const target = window as unknown as { __prevented: Record<string, boolean> }
    target.__prevented = {}
    window.addEventListener('keydown', (event) => {
      if (event.key === 'a' || event.key === 'd' || event.key === 'i') {
        target.__prevented[event.key] = event.defaultPrevented
      }
    }, true)
  })
}
async function preventedFor(page: Page, key: string): Promise<boolean> {
  return await page.evaluate((name) => {
    const target = window as unknown as { __prevented: Record<string, boolean> }
    return target.__prevented[name] === true
  }, key)
}

test('selection shortcuts work while a select control has focus and never reach the browser', async ({ page }) => {
  await open(page, 'selection-solid')
  await activateSelection(page)
  // 模拟用户切完场景/泊位后的真实焦点：<select> 上。
  await page.getByLabel('Scenario').focus()
  await recordPrevented(page)
  await page.keyboard.press('Control+a')
  await expect(page.locator(OVERLAY)).toHaveCount(1, { timeout: 20_000 })
  expect(await preventedFor(page, 'a'), 'Ctrl+A 必须被应用截获（否则浏览器全选页面）').toBe(true)

  await page.keyboard.press('Control+d')
  await expect(page.locator(OVERLAY)).toHaveCount(0, { timeout: 20_000 })
  expect(await preventedFor(page, 'd'), 'Ctrl+D 必须被应用截获（否则浏览器弹出收藏）').toBe(true)
  // 焦点仍在 select 上时再按一次 A，仍应生效（快捷键不依赖画布焦点）。
  await page.keyboard.press('Control+a')
  await expect(page.locator(OVERLAY)).toHaveCount(1, { timeout: 20_000 })
})

test('text inputs keep native Ctrl+A but Cmd/Ctrl+D is still intercepted', async ({ page }) => {
  await open(page, 'selection-solid')
  await page.locator('[data-canvasforge-region="tool-rail"]').getByRole('button', { name: 'Selection', exact: true }).click()
  await page.locator(`${OPTIONS} [data-canvasforge-selection-mode="wand"]`).click()
  const input = page.locator('[data-canvasforge-wand-tolerance]').first()
  await input.click()
  await recordPrevented(page)
  await page.keyboard.press('Control+a')
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  expect(await preventedFor(page, 'a'), '文本输入框内 Ctrl+A 应保留原生行为').toBe(false)
  await page.keyboard.press('Control+d')
  expect(await preventedFor(page, 'd'), '文本输入框内 Ctrl+D 也必须拦住浏览器收藏').toBe(true)
})

// Mask to selection 的旧 draft 预览语义待重写。
test.skip('layers context menu "Mask to selection" produces a visible draft preview', async ({ page }) => {
  await open(page, 'selection-solid')
  // 有蒙版的图层：右键图层行打开菜单。
  const row = page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item').first()
  await row.waitFor()
  await row.click({ button: 'right' })
  const item = page.getByRole('menuitem', { name: 'Mask to selection' })
  await expect(item).toBeVisible({ timeout: 20_000 })
  await item.click()
  // 关键：点击后必须出现覆盖层（预览草稿），而不是"看起来没反应"。
  await expect(page.locator(OVERLAY)).toHaveCount(1, { timeout: 20_000 })
  await expect(page.locator(OVERLAY)).toHaveAttribute('data-selection-document-rect', /.+/, { timeout: 20_000 })
  // 选区工具应已激活，Confirm 可直接把预览落成 1 笔历史。
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
})
