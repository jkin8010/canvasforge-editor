import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })

/** TEX-01：对象贴图的端到端验收（进入 → 调参 → 应用 → 撤销）。 */

const LAYERS = '[data-canvasforge-region="layers-panel"]'
const OPTIONS = '[data-canvasforge-region="texture-options"]'
const UNDO = '[data-canvasforge-action="undo"]'
const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'

async function open(page: Page, scenario = 'local-warp'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await page.addStyleTag({ content: '[data-canvasforge-server-upload-missing-token],[data-canvasforge-region="project-bar"]{display:none!important}' })
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  // 用位图 PNG 场景：贴图需要可采样的位图源。
  await page.getByLabel('Scenario').selectOption(scenario)
  await page.waitForTimeout(800)
  await page.waitForTimeout(1500)
}

async function startTexture(page: Page): Promise<void> {
  const row = page.locator(`${LAYERS} .canvasforge-layer-item`).first()
  await expect(row).toBeVisible()
  await row.click({ button: 'right' })
  const entry = page.locator('[data-canvasforge-layer-action="apply-texture"]')
  await expect(entry).toBeVisible({ timeout: 10_000 })
  if (await entry.isDisabled()) test.skip(true, 'texture-composite capability is unavailable')
  await entry.click()
  // TEX-01：菜单先打开纹理选择器，选定纹理后才进入贴图会话。
  const picker = page.locator('[data-canvasforge-region="texture-picker"]')
  await expect(picker).toBeVisible({ timeout: 10_000 })
  const builtin = picker.locator('[data-canvasforge-texture-pick]').first()
  await expect(builtin).toBeVisible({ timeout: 10_000 })
  await builtin.click()
  await expect(page.locator(OPTIONS)).toBeVisible({ timeout: 10_000 })
}

test('starts a texture session and disables Apply before any change', async ({ page }) => {
  await open(page)
  await startTexture(page)
  const options = page.locator(OPTIONS)
  await expect(options).toHaveAttribute('data-canvasforge-texture-status', 'editing')
  await expect(options).toHaveAttribute('data-canvasforge-texture-projection', 'plane')
  await expect(options).toHaveAttribute('data-canvasforge-texture-can-apply', 'false')
  await expect(page.locator('[data-canvasforge-texture-apply]')).toBeDisabled()
})

test('plane mode shows a preview overlay too', async ({ page }) => {
  await open(page)
  await startTexture(page)
  const overlay = page.locator('[data-canvasforge-region="texture-quad-overlay"]')
  // 默认就是 plane 模式：预览必须存在（此前只有 quad 有预览）。
  await expect(overlay).toBeVisible({ timeout: 10_000 })
  await expect(overlay).toHaveAttribute('data-canvasforge-texture-overlay-mode', 'plane')
})

test('adjusting opacity enables Apply without touching history', async ({ page }) => {
  await open(page)
  await startTexture(page)
  await page.locator('[data-canvasforge-texture-opacity]').fill('50')
  await expect(page.locator(OPTIONS)).toHaveAttribute('data-canvasforge-texture-can-apply', 'true')
  // 调参阶段不得产生主 History。
  await expect(page.locator(UNDO)).toBeDisabled()
})

test('cancelling discards the draft and leaves the document untouched', async ({ page }) => {
  await open(page)
  await startTexture(page)
  await page.locator('[data-canvasforge-texture-opacity]').fill('30')
  await expect(page.locator(OPTIONS)).toHaveAttribute('data-canvasforge-texture-can-apply', 'true')

  await page.locator('[data-canvasforge-texture-cancel]').click()
  await expect(page.locator(OPTIONS)).toHaveCount(0)
  await expect(page.locator(UNDO)).toBeDisabled()
})

test('switching to four-corner projection hides plane fields', async ({ page }) => {
  await open(page)
  await startTexture(page)
  await expect(page.locator('[data-canvasforge-texture-offset-x]')).toBeVisible()
  await page.locator('[data-canvasforge-texture-projection-option="quad"]').click()
  await expect(page.locator(OPTIONS)).toHaveAttribute('data-canvasforge-texture-projection', 'quad')
  await expect(page.locator('[data-canvasforge-texture-offset-x]')).toHaveCount(0)
  // 切模式本身也算一次变化。
  await expect(page.locator(OPTIONS)).toHaveAttribute('data-canvasforge-texture-can-apply', 'true')
})

test('applying a texture commits exactly one undoable edit', async ({ page }) => {
  await open(page)
  await startTexture(page)
  await page.locator('[data-canvasforge-texture-opacity]').fill('60')
  await expect(page.locator(OPTIONS)).toHaveAttribute('data-canvasforge-texture-can-apply', 'true')

  await page.locator('[data-canvasforge-texture-apply]').click()
  await expect(page.locator(OPTIONS)).toHaveCount(0, { timeout: 60_000 })
  await expect(page.locator(UNDO)).toBeEnabled({ timeout: 10_000 })
  await page.locator(UNDO).click()
  await expect(page.locator('[data-canvasforge-action="redo"]')).toBeEnabled({ timeout: 10_000 })
})

test('refuses text layers instead of silently rasterizing them', async ({ page }) => {
  await open(page, 'selection-layers')
  // 该场景含文本图层；找一个文本行右键，贴图入口应不可用或提示。
  const textRow = page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="text"]`).first()
  if (await textRow.count() === 0) test.skip(true, 'scenario has no text layer')
  await textRow.click({ button: 'right' })
  const entry = page.locator('[data-canvasforge-layer-action="apply-texture"]')
  if (await entry.count() === 0) test.skip(true, 'menu entry is hidden for non-image layers')
  // 即使入口可见，点击后也不应直接进入贴图会话（非位图会被拒绝）。
  await entry.click()
  await expect(page.locator(OPTIONS)).toHaveCount(0)
})

test('texture picker lists document assets and can be cancelled', async ({ page }) => {
  await open(page)
  const row = page.locator(`${LAYERS} .canvasforge-layer-item`).first()
  await row.click({ button: 'right' })
  const entry = page.locator('[data-canvasforge-layer-action="apply-texture"]')
  await expect(entry).toBeVisible({ timeout: 10_000 })
  if (await entry.isDisabled()) test.skip(true, 'texture-composite capability is unavailable')
  await entry.click()

  const picker = page.locator('[data-canvasforge-region="texture-picker"]')
  await expect(picker).toBeVisible({ timeout: 10_000 })
  // 必须提供导入入口。
  await expect(picker.locator('[data-canvasforge-texture-import]')).toBeAttached()

  await picker.locator('[data-canvasforge-texture-picker-cancel]').click()
  await expect(picker).toHaveCount(0)
  // 取消后不应进入会话。
  await expect(page.locator(OPTIONS)).toHaveCount(0)
})

test('dragging a four-corner handle edits the draft only', async ({ page }) => {
  await open(page)
  await startTexture(page)
  await page.locator('[data-canvasforge-texture-projection-option="quad"]').click()
  await expect(page.locator(OPTIONS)).toHaveAttribute('data-canvasforge-texture-projection', 'quad')

  const overlay = page.locator('[data-canvasforge-region="texture-quad-overlay"]')
  await expect(overlay).toBeVisible({ timeout: 10_000 })
  const box = await overlay.boundingBox()
  if (!box) throw new Error('quad overlay has no box')

  // 四角默认落在图层四角；拖左上角（文档原点映射到屏幕的位置）。
  const viewportAttr = await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport')
  const [zoom, panX, panY] = (viewportAttr ?? '1,0,0').split(',').map(Number) as [number, number, number]
  const start = { x: box.x + (panX ?? 0), y: box.y + (panY ?? 0) }
  const distance = 12 * (zoom ?? 1)

  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x + distance, start.y + distance, { steps: 6 })
  await page.mouse.up()

  // 拖动后应有可应用的变化，且不产生主 History。
  await expect(page.locator(OPTIONS)).toHaveAttribute('data-canvasforge-texture-can-apply', 'true')
  await expect(page.locator(UNDO)).toBeDisabled()
})

test('keeps Apply, Reset and Cancel inside the viewport', async ({ page }) => {
  // 内容曾宽达 1337px 而可用宽度只有 773px，把三个按钮推到屏幕右侧之外：
  // 用户看得到界面却点不到「应用」。两列布局修复后必须始终完整可见。
  await open(page)
  await startTexture(page)
  for (const width of [1100, 1440, 1920]) {
    await page.setViewportSize({ width, height: 860 })
    await page.waitForTimeout(400)
    for (const action of ['reset', 'apply', 'cancel']) {
      const button = page.locator(`[data-canvasforge-texture-${action}]`)
      await expect(button).toBeVisible()
      const box = await button.boundingBox()
      expect(box, `${action} missing at ${width}px`).toBeTruthy()
      expect(box!.x, `${action} starts off-screen at ${width}px`).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width, `${action} ends past the viewport at ${width}px`).toBeLessThanOrEqual(width)
    }
  }
})
