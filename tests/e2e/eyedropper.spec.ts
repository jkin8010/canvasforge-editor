import { expect, test } from '@playwright/test'

/** CUT-07-EYEDROPPER：取色器从文档原生合成采样并写入填充色。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const SWATCH = '[data-canvasforge-eyedropper-swatch]'

test('eyedropper samples the composed document colour at native resolution', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Scenario').selectOption('selection-solid')
  await page.waitForTimeout(600)
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Eyedropper', exact: true }).click()
  await expect(page.locator('[data-canvasforge-region="context-options"] [data-canvasforge-eyedropper-swatch]')).toBeVisible()
  // CUT-07-EYEDROPPER-CURSOR：工具激活时画布使用专用吸管光标，而不是默认箭头/十字。
  await expect(page.locator(VIEWPORT)).toHaveCSS('cursor', /data:image\/png.*crosshair/)
  await expect(page.locator(`${VIEWPORT} canvas`).first()).toHaveCSS('cursor', /data:image\/png.*crosshair/)
  // 可移动元素/覆盖层在取色器下也必须显示吸管，而不是 move/grab。
  const cursorBox = await page.locator(VIEWPORT).boundingBox()
  if (!cursorBox) throw new Error('no viewport box')
  await page.mouse.move(cursorBox.x + cursorBox.width / 2, cursorBox.y + cursorBox.height / 2)
  await page.waitForTimeout(200)
  const hitCursors = await page.evaluate(({ x, y }) => document.elementsFromPoint(x, y)
    .filter((element) => element.closest('[data-canvasforge-region="canvas-viewport"]'))
    .map((element) => getComputedStyle(element).cursor), { x: cursorBox.x + cursorBox.width / 2, y: cursorBox.y + cursorBox.height / 2 })
  expect(hitCursors.length).toBeGreaterThan(0)
  expect(hitCursors.every((cursor) => cursor.includes('data:image/png'))).toBe(true)
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('no viewport')
  const [zoom, panX, panY] = (await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  const toScreen = (x: number, y: number): { x: number; y: number } => ({ x: box.x + panX + x * zoom, y: box.y + panY + y * zoom })
  // selection-solid：图像 960×640 缩放 0.9375、居中于 1280×720；黑色块在图像局部 (240,160)-(720,480)。
  const black = toScreen(640, 360)
  await page.mouse.click(black.x, black.y)
  await expect(page.locator(SWATCH)).toHaveCSS('background-color', 'rgb(0, 0, 0)', { timeout: 20_000 })
  // CUT-07-EYEDROPPER-FEEDBACK：取色点击位置出现取到的颜色色环并自动淡出。
  const feedback = page.locator('[data-canvasforge-eyedropper-feedback]')
  await expect(feedback).toHaveAttribute('data-canvasforge-eyedropper-feedback', 'sampled', { timeout: 20_000 })
  await expect(feedback).toHaveAttribute('data-canvasforge-eyedropper-color', '#000000')
  await expect(feedback).toHaveCSS('border-top-color', 'rgb(0, 0, 0)')
  await expect(feedback).toBeHidden({ timeout: 5_000 })
  const white = toScreen(230, 90)
  await page.mouse.click(white.x, white.y)
  await expect(page.locator(SWATCH)).toHaveCSS('background-color', 'rgb(255, 255, 255)', { timeout: 20_000 })
})
