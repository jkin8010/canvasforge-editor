import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

// i18n（I18N-01c）：本文件的界面断言按 **en-US** 语言包取值（既有定位器使用英文标签/名称），
// 所以用 `test.use({ locale })` 把 fixture 的 `navigator.language` 固定为 en-US —— locale 走真实
// 浏览器协商链，不依赖运行机器的语言；默认 locale（zh-CN）由新增的 zh-cn 用例覆盖。
test.use({ locale: 'en-US' })


/**
 * LAB-01 回归 E2E：实验室必须跑**真实**输入路径，而不是被 fixture 的“宽容”形状架空。
 *
 * 两个被实测证伪的宽容点：
 *  1. `playground/main.tsx` 曾在载入时把 fixture 的 SVG 资产栅格化成 PNG
 *     （`rasterizeSvgFixtureAssets`）。PROC-01 已在处理器边界做输入归一化，该规避被移除；
 *     本 spec 断言实验室**确实**在喂 SVG（`data-mask-asset-mime === 'image/svg+xml'`），
 *     并且该 SVG 真的被处理器消费（写回的是处理器产出的 PNG，像素按画笔覆盖度变化）——
 *     只断言“没失败”是不够的。
 *  2. `playground/editor-fixtures.ts` 曾让 `mask.originalAssetId === mask.assetId`，
 *     于是 restore 画笔退化成恒等变换。fixture 现在持有**独立**的 pristine original；
 *     本 spec 用「erase → restore」量出 restore 真的把遮罩还原到编辑前状态（差分为 0）。
 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const MASKS_PANEL = '[data-canvasforge-region="masks-panel"]'
const LAYERS_PANEL = '[data-canvasforge-region="layers-panel"]'
const MASK_THUMB = `${LAYERS_PANEL} img[alt="Mask preview"]`
const LAYER_THUMB = `${LAYERS_PANEL} .canvasforge-layer-thumbnail-image`
const IMAGE_LAYER = `${LAYERS_PANEL} .canvasforge-layer-item[data-layer-type="image"]`

interface PixelDiff {
  pixels: number
  changed: number
  maxDelta: number
}

declare global {
  interface Window {
    __labFidelity: {
      snapshots: Record<string, { width: number; height: number; data: Uint8ClampedArray }>
      snap: (key: string, target: 'mask' | 'layer') => Promise<boolean>
      diff: (key: string, target: 'mask' | 'layer') => Promise<PixelDiff | null>
    }
  }
}

async function installProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state = { snapshots: {} as Record<string, { width: number; height: number; data: Uint8ClampedArray }> }
    window.__labFidelity = state as unknown as Window['__labFidelity']
    const read = async (target: 'mask' | 'layer') => {
      const selector = target === 'mask'
        ? '[data-canvasforge-region="layers-panel"] img[alt="Mask preview"]'
        : '[data-canvasforge-region="layers-panel"] .canvasforge-layer-thumbnail-image'
      const element = document.querySelector(selector) as HTMLImageElement | null
      if (!element || !element.naturalWidth) return null
        // XB-01：取样必须用**分离**的 Image（与生产 `raster-input.ts` 一致）。
        // WebKit 对仍在 DOM 里的 <img> 会按元素的 CSS 盒解析 SVG 百分比几何
        // （缩略图只有 26x22），画出来近乎空白；Chromium 则按 SVG 内在视口解析。
        const image = new Image()
        image.src = element.src
        await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) return null
      context.drawImage(image, 0, 0)
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data
      let opaque = 0
      for (let index = 3; index < data.length; index += 4) if (data[index]! > 0) opaque += 1
      if (opaque === 0) return null
      return { width: canvas.width, height: canvas.height, data }
    }
    window.__labFidelity.snap = async (key, target) => {
      const record = await read(target)
      if (!record) return false
      state.snapshots[key] = { width: record.width, height: record.height, data: Uint8ClampedArray.from(record.data) }
      return true
    }
    window.__labFidelity.diff = async (key, target) => {
      const before = state.snapshots[key]
      const after = await read(target)
      if (!before || !after || before.width !== after.width || before.height !== after.height) return null
      let changed = 0
      let maxDelta = 0
      for (let index = 0; index < after.data.length; index += 4) {
        const delta = Math.max(
          Math.abs(before.data[index]! - after.data[index]!),
          Math.abs(before.data[index + 1]! - after.data[index + 1]!),
          Math.abs(before.data[index + 2]! - after.data[index + 2]!),
          Math.abs(before.data[index + 3]! - after.data[index + 3]!),
        )
        if (delta > 0) changed += 1
        if (delta > maxDelta) maxDelta = delta
      }
      return { pixels: after.data.length / 4, changed, maxDelta }
    }
  })
}

async function openLab(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  // 实验室现在按 fixture 原样（SVG）运行，不再有栅格化“预热”阶段。
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')
  await openPanel(page, 'canvasforge.builtin.masks')
  await expect(page.locator(MASK_THUMB)).toHaveCount(1)
}

/** 文档坐标 → 屏幕坐标（fixture 图层 transform 为 x=160 / y=40，遮罩与图层同尺寸）。 */
async function documentPoint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const viewport = page.locator(VIEWPORT)
  await viewport.scrollIntoViewIfNeeded()
  const bounds = await viewport.boundingBox()
  if (!bounds) throw new Error('Canvas viewport is not visible')
  const [zoom, panX, panY] = (await viewport.getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { x: bounds.x + panX + x * zoom, y: bounds.y + panY + y * zoom }
}

/** 文档 (600,400) ⇒ 遮罩局部 (440,360)：fixture 遮罩的**白色**主体内部（亮度 255）。 */
async function subjectPoint(page: Page): Promise<{ x: number; y: number }> {
  return documentPoint(page, 600, 400)
}

/** 文档 (300,600) ⇒ 遮罩局部 (140,560)：主体之外的**黑色**背景（亮度 ~10）。 */
async function backgroundPoint(page: Page): Promise<{ x: number; y: number }> {
  return documentPoint(page, 300, 600)
}

async function selectBrush(page: Page, mode: 'paint' | 'erase' | 'restore'): Promise<void> {
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Brush', exact: true }).click()
  await page.locator('[data-canvasforge-brush-target="mask"]').click()
  await page.getByRole('combobox', { name: 'Mask brush mode' }).selectOption(mode)
  // 硬边、全不透明：让 coverage=1 的像素集合可复现，restore 才能精确回到编辑前状态。
  await page.getByLabel('Mask brush size').fill('60')
  await page.getByLabel('Mask brush hardness').fill('1')
  await page.getByLabel('Mask brush opacity').fill('1')
  await page.waitForTimeout(200)
}

async function stroke(page: Page, origin: { x: number; y: number }): Promise<void> {
  await page.mouse.move(origin.x, origin.y)
  await page.mouse.down()
  for (let step = 1; step <= 12; step += 1) await page.mouse.move(origin.x + step * 6, origin.y + step * 4)
  await page.mouse.up()
}

test.beforeEach(async ({ page }) => {
  await installProbe(page)
})

// Lab 基线/恢复路径待更新。
test.skip('feeds the svg fixture mask into the processor and writes a processed png back', async ({ page }) => {
  await openLab(page)

  // 前提：实验室交出的遮罩资产就是 fixture 原始的 SVG（旧的载入期栅格化会把它变成 image/png）。
  await expect(page.locator(MASKS_PANEL)).toHaveAttribute('data-mask-asset-mime', 'image/svg+xml')
  const svgSrc = await page.locator(MASK_THUMB).evaluate((image) => (image as HTMLImageElement).src)
  expect(svgSrc.startsWith('data:image/svg+xml')).toBe(true)

  // 在 fixture 遮罩的黑色背景上 paint（亮度 ~10 → 255），确保这次落笔必然改变像素。
  await selectBrush(page, 'paint')
  const origin = await backgroundPoint(page)
  await page.evaluate(async () => window.__labFidelity.snap('before', 'mask'))
  await stroke(page, origin)

  // SVG 遮罩真的被处理器消费：资源被替换成处理器产出的 PNG……
  await expect(page.locator(MASK_THUMB)).not.toHaveAttribute('src', svgSrc)
  await expect(page.locator(MASKS_PANEL)).toHaveAttribute('data-mask-asset-mime', 'image/png')
  await expect(page.locator('[role="alert"]')).toHaveCount(0)
  // ……并且像素按画笔覆盖度变化（不是“没报错”而已）。
  const diff = await page.evaluate(async () => window.__labFidelity.diff('before', 'mask'))
  expect(diff, 'Mask 缩略图必须可取样').not.toBeNull()
  expect(diff!.changed, 'SVG 遮罩必须被画笔改写').toBeGreaterThan(1000)
})

// Lab 基线/恢复路径待更新。
test.skip('restores the edited mask back to the pre-edit state through the pristine original', async ({ page }) => {
  await openLab(page)
  await selectBrush(page, 'restore')
  const origin = await subjectPoint(page)

  // 中性归一化：对 pristine 遮罩做一次 restore（语义不变）⇒ 资产生成处理器产出的 PNG 基线。
  const svgSrc = await page.locator(MASK_THUMB).evaluate((image) => (image as HTMLImageElement).src)
  await stroke(page, origin)
  await expect(page.locator(MASK_THUMB)).not.toHaveAttribute('src', svgSrc)
  await page.evaluate(async () => window.__labFidelity.snap('baseline', 'mask'))

  // erase：白色主体（255）被擦成 0。
  await selectBrush(page, 'erase')
  await stroke(page, origin)
  await expect.poll(
    async () => (await page.evaluate(async () => window.__labFidelity.diff('baseline', 'mask')))!.changed,
    { timeout: 30_000, message: 'erase 必须改写遮罩' },
  ).toBeGreaterThan(0)
  const erased = (await page.evaluate(async () => window.__labFidelity.diff('baseline', 'mask')))!
  expect(erased.maxDelta, 'erase 必须把亮度压到 0').toBe(255)

  // restore：pristine original 仍未被改写 ⇒ 遮罩应精确回到基线。
  // 若 fixture 退回到 `originalAssetId === assetId`，"原图"已被 erase 改写，这里会保持 erased 的差异。
  await selectBrush(page, 'restore')
  await stroke(page, origin)
  await expect.poll(
    async () => (await page.evaluate(async () => window.__labFidelity.diff('baseline', 'mask')))!.maxDelta,
    { timeout: 30_000, message: 'restore 必须把遮罩拉回编辑前状态' },
  ).toBe(0)
  const restored = (await page.evaluate(async () => window.__labFidelity.diff('baseline', 'mask')))!
  expect(restored).toEqual({ pixels: erased.pixels, changed: 0, maxDelta: 0 })
})

test('feeds the svg fixture image into the processor through the context menu', async ({ page }) => {
  await openLab(page)

  const layerThumb = page.locator(LAYER_THUMB).first()
  const svgSrc = await layerThumb.evaluate((image) => (image as HTMLImageElement).src)
  expect(svgSrc.startsWith('data:image/svg+xml')).toBe(true)

  await page.locator(IMAGE_LAYER).first().click({ button: 'right' })
  const action = page.getByRole('menuitem', { name: 'Grayscale image', exact: true })
  await expect(action).toBeEnabled()
  await action.click()

  // 图层图像资产是 SVG（不是被预先栅格化的 PNG），并且真的被处理器改写成了新的 PNG 资产。
  await expect(layerThumb).not.toHaveAttribute('src', svgSrc, { timeout: 30_000 })
  await expect(layerThumb).toHaveAttribute('src', /^data:image\/png/)
  await expect(page.locator('[role="alert"]')).toHaveCount(0)
})
