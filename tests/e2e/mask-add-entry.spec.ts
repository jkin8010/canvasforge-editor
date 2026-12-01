import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

// i18n（I18N-01c）：本文件的界面断言按 **en-US** 语言包取值（既有定位器使用英文标签/名称），
// 所以用 `test.use({ locale })` 把 fixture 的 `navigator.language` 固定为 en-US —— locale 走真实
// 浏览器协商链，不依赖运行机器的语言；默认 locale（zh-CN）由新增的 zh-cn 用例覆盖。
test.use({ locale: 'en-US' })


/**
 * PROC-03：#1「Add mask」入口的端到端覆盖（此前为零）。
 *
 * `createAddRasterMaskPatches` 是「Add mask」的唯一后端，它**有意**产出一张 SVG 遮罩
 * （`src/core/document/mask-types.ts` 的决策记录：960×640 的 data URL 239 字符；
 * 同步纯函数若产 PNG 只能写未压缩 deflate ⇒ 820,226 字符）。本 spec 钉住两件事：
 *  ① 新建遮罩从**诞生起**就是 `image/svg+xml`（不是 PNG）；
 *  ② 该 SVG **确实**经处理器边界的 `rasterBytes` 归一化后被消费 —— 写回的是处理器产出的 PNG，
 *     且落笔处的像素真的被改写成画笔覆盖度对应的值（不是“没报错”）。
 */

const MASKS_PANEL = '[data-canvasforge-region="masks-panel"]'
const MASK_THUMB = '[data-canvasforge-region="layers-panel"] img[alt="Mask preview"]'

async function maskPixel(page: Page, x: number, y: number): Promise<number[]> {
  return page.locator(MASK_THUMB).evaluate(async (element, [px, py]) => {
    // XB-01：必须画**分离**的 Image（与生产 `raster-input.ts` 一致）。WebKit 对仍在 DOM 里的
    // <img> 会按元素 CSS 盒解析 SVG 百分比几何（缩略图 26x22），直接 drawImage 得到空白。
    const source = element as HTMLImageElement
    const image = new Image()
    image.src = source.src
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    context.drawImage(image, 0, 0)
    return [...context.getImageData(px!, py!, 1, 1).data]
  }, [x, y])
}

test('creates an intentional svg mask from the masks panel and consumes it through the processor', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')
  await openPanel(page, 'canvasforge.builtin.masks')

  const masks = page.locator(MASKS_PANEL)
  const fixtureMaskAssetId = await masks.getAttribute('data-mask-asset-id')
  expect(fixtureMaskAssetId).toBeTruthy()

  // 「Add mask」只在图层没有遮罩时可用：先移除 fixture 遮罩。
  await masks.getByRole('button', { name: 'Remove', exact: true }).click()
  const addMask = masks.getByRole('button', { name: 'Add mask', exact: true })
  await expect(addMask).toBeVisible()
  await addMask.click()

  // ① 新建遮罩是有意的 SVG 容器（决策记录见 mask-types.ts）。
  await expect(masks).toHaveAttribute('data-mask-asset-mime', 'image/svg+xml')
  await expect(masks).not.toHaveAttribute('data-mask-asset-id', fixtureMaskAssetId!)
  await expect(page.locator(MASK_THUMB)).toHaveCount(1)
  const svgSrc = await page.locator(MASK_THUMB).evaluate((element) => (element as HTMLImageElement).src)
  expect(svgSrc.startsWith('data:image/svg+xml')).toBe(true)

  // 默认遮罩是纯白（亮度 255），落笔前先确认这个前提。
  const [beforeStroke] = await maskPixel(page, 440, 360)
  expect(beforeStroke).toBe(255)

  // ② erase 落笔：遮罩 localStorage 坐标 (440,360) 对应文档 (600,400)（图层 transform x=160/y=40）。
  await page.locator('[data-canvasforge-region="tool-rail"]').getByRole('button', { name: 'Brush', exact: true }).click()
  await page.locator('[data-canvasforge-brush-target="mask"]').click()
  await page.locator('[data-canvasforge-mask-brush-mode="erase"]').click()
  await page.getByLabel('Mask brush size').fill('60')
  await page.getByLabel('Mask brush hardness').fill('1')
  await page.getByLabel('Mask brush opacity').fill('1')
  await page.waitForTimeout(150)

  const viewport = page.locator('[data-canvasforge-region="canvas-viewport"]')
  const bounds = await viewport.boundingBox()
  if (!bounds) throw new Error('Canvas viewport is not visible')
  const [zoom, panX, panY] = (await viewport.getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  const start = { x: bounds.x + panX + 600 * zoom, y: bounds.y + panY + 400 * zoom }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) await page.mouse.move(start.x + step * 6, start.y + step * 4)
  await page.mouse.up()

  // SVG 遮罩被真的消费：资产被换成处理器写回的 PNG……
  await expect(masks).toHaveAttribute('data-mask-asset-mime', 'image/png', { timeout: 30_000 })
  await expect(page.locator(MASK_THUMB)).not.toHaveAttribute('src', svgSrc)
  // ……并且像素真的按画笔覆盖度被擦除（落笔处变黑、未落笔处仍是白）。
  await expect.poll(async () => (await maskPixel(page, 440, 360))[0], { timeout: 15_000 }).toBe(0)
  const [untouched] = await maskPixel(page, 10, 10)
  expect(untouched).toBe(255)

  await expect(page.locator('[role="alert"]')).toHaveCount(0)
  expect(pageErrors).toEqual([])
})
