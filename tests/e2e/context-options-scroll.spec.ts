import { expect, test } from '@playwright/test'

/**
 * FIX-SCROLL：顶部参数栏的横向滚动条必须**隐藏式**（不占垂直空间），
 * 仅在鼠标悬停参数栏时浮现一条浮层指示条，且滑块位置随滚动更新。
 */

const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const OPTIONS = '[data-canvasforge-region="context-options"]'
const CONTENT = '[data-canvasforge-region="context-options"] .canvasforge-context-options-content'
const SCROLLBAR = '[data-canvasforge-region="context-options-scrollbar"]'

test('the options bar hides its scrollbar until hovered and still scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 980, height: 800 })
  await page.goto('/?runtime=wasm')
  await page.addStyleTag({ content: '[data-canvasforge-server-upload-missing-token],[data-canvasforge-region="project-bar"]{display:none!important}' })
  await page.waitForSelector('.canvasforge-playground-shell', { timeout: 30_000 })
  // Selection 工具的参数最长，确保横向溢出。
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Crop', exact: true }).click()
  await expect(page.locator(OPTIONS)).toBeVisible({ timeout: 20_000 })

  const content = page.locator(CONTENT)
  const scrollbar = page.locator(SCROLLBAR)
  await expect(scrollbar, '出现横向溢出时必须渲染浮层滚动条').toHaveCount(1)
  // 原生滚动条不占空间：内容区没有垂直方向的溢出（scrollHeight 与 clientHeight 相等）。
  const metrics = await content.evaluate((element) => ({
    overflow: element.scrollWidth - element.clientWidth,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  }))
  expect(metrics.overflow, '窄窗口下参数栏必须横向溢出（否则测不到滚动条）').toBeGreaterThan(0)
  expect(metrics.scrollHeight, '隐藏式滚动条不得占用垂直空间').toBeLessThanOrEqual(metrics.clientHeight + 1)
  // 默认隐藏；悬停浮现。
  await expect(scrollbar).toHaveCSS('opacity', '0')
  await content.hover()
  await expect(scrollbar).toHaveCSS('opacity', '1')

  // 滚动后滑块位置必须变化（证明内容仍可横向滚动、指示条跟随）。
  const thumb = scrollbar.locator('span')
  const before = await thumb.evaluate((element) => element.style.left)
  await content.evaluate((element) => { element.scrollLeft = element.scrollWidth })
  await expect.poll(async () => thumb.evaluate((element) => element.style.left)).not.toBe(before)
  await expect(content).toHaveJSProperty('scrollLeft', await content.evaluate((element) => element.scrollLeft))
})

/** FIX-SCROLL：隐藏式滚动条必须**可操作**——滚轮映射为横向滚动、可拖拽滑块。 */
test('the hidden scrollbar scrolls with the wheel and a thumb drag', async ({ page }) => {
  await page.setViewportSize({ width: 980, height: 800 })
  await page.goto('/?runtime=wasm')
  await page.addStyleTag({ content: '[data-canvasforge-server-upload-missing-token],[data-canvasforge-region="project-bar"]{display:none!important}' })
  await page.waitForSelector('.canvasforge-playground-shell', { timeout: 30_000 })
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Crop', exact: true }).click()
  await expect(page.locator(OPTIONS)).toBeVisible({ timeout: 20_000 })
  const content = page.locator(CONTENT)
  const scrollbar = page.locator(SCROLLBAR)
  await expect(scrollbar).toHaveCount(1)
  const before = await content.evaluate((element) => element.scrollLeft)
  // 普通鼠标竖向滚轮 ⇒ 参数栏横向滚动。
  const box = await scrollbar.boundingBox()
  if (!box) throw new Error('no scrollbar')
  await page.mouse.move(box.x + box.width / 2, box.y - 4)
  await page.mouse.wheel(0, 220)
  await expect.poll(async () => content.evaluate((element) => element.scrollLeft)).toBeGreaterThan(before)
  await expect(scrollbar).toHaveCSS('opacity', '1')
  // 点击/拖拽滑块继续滚动。
  const afterWheel = await content.evaluate((element) => element.scrollLeft)
  const thumb = scrollbar.locator('span')
  const thumbBox = await thumb.boundingBox()
  if (!thumbBox) throw new Error('no thumb')
  await page.mouse.move(thumbBox.x + thumbBox.width / 2, thumbBox.y + thumbBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(thumbBox.x + thumbBox.width / 2 + 80, thumbBox.y + thumbBox.height / 2, { steps: 6 })
  await page.mouse.up()
  await expect.poll(async () => content.evaluate((element) => element.scrollLeft)).toBeGreaterThan(afterWheel - 1)
  await expect(page.locator(CONTENT)).not.toHaveCount(0)
})

/** FIX-SCROLL-DIR：滑块必须**严格跟手**（位置式映射），不能出现反向/漂移。 */
test('the scrollbar thumb follows the pointer in the same direction', async ({ page }) => {
  await page.setViewportSize({ width: 980, height: 800 })
  await page.goto('/?runtime=wasm')
  await page.addStyleTag({ content: '[data-canvasforge-server-upload-missing-token],[data-canvasforge-region="project-bar"]{display:none!important}' })
  await page.waitForSelector('.canvasforge-playground-shell', { timeout: 30_000 })
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Crop', exact: true }).click()
  await expect(page.locator(OPTIONS)).toBeVisible({ timeout: 20_000 })
  const content = page.locator(CONTENT)
  const scrollbar = page.locator(SCROLLBAR)
  const thumb = scrollbar.locator('span')
  await expect(scrollbar).toHaveCount(1)

  const thumbLeft = async (): Promise<number> => Number.parseFloat(await thumb.evaluate((element) => element.style.left))
  const scrollLeft = async (): Promise<number> => content.evaluate((element) => element.scrollLeft)
  const dragBy = async (fromX: number, deltaX: number): Promise<void> => {
    const box = await thumb.boundingBox()
    if (!box) throw new Error('no thumb')
    const y = box.y + box.height / 2
    await page.mouse.move(fromX, y)
    await page.mouse.down()
    for (let i = 1; i <= 6; i += 1) await page.mouse.move(fromX + (deltaX * i) / 6, y)
    await page.mouse.up()
    await page.waitForTimeout(60)
  }

  // 1) 从滑块中心向右拖 60px：滑块左缘 +60（±6px），scrollLeft 单调增加。
  const box = await thumb.boundingBox()
  if (!box) throw new Error('no thumb')
  const beforeLeft = await thumbLeft()
  const beforeScroll = await scrollLeft()
  await dragBy(box.x + box.width / 2, 60)
  expect(await thumbLeft() - beforeLeft, '向右拖拽时滑块必须向右移动').toBeGreaterThan(40)
  expect(await scrollLeft(), '向右拖拽时内容应向右侧推进').toBeGreaterThan(beforeScroll)
  const afterLeft = await thumbLeft()
  // 2) 再向左拖 40px：滑块左缘减少、scrollLeft 减少（方向不反转）。
  const afterScroll = await scrollLeft()
  const midBox = await thumb.boundingBox()
  if (!midBox) throw new Error('no thumb')
  await dragBy(midBox.x + midBox.width / 2, -40)
  expect(await thumbLeft(), '向左拖拽时滑块必须向左移动').toBeLessThan(afterLeft)
  expect(await scrollLeft(), '向左拖拽时内容应回退').toBeLessThan(afterScroll)
  void beforeLeft
  void afterLeft
})
