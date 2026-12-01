import { expect, test, type Locator, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

// i18n（I18N-01c）：本文件的界面断言按 **en-US** 语言包取值（既有定位器使用英文标签/名称），
// 所以用 `test.use({ locale })` 把 fixture 的 `navigator.language` 固定为 en-US —— locale 走真实
// 浏览器协商链，不依赖运行机器的语言；默认 locale（zh-CN）由新增的 zh-cn 用例覆盖。
test.use({ locale: 'en-US' })


/**
 * MASK-BRUSH-02 回归 E2E：画笔结果必须真的写进遮罩并出现在画布上。
 *
 * 背景：规范遮罩是**不透明灰度**、由亮度承载覆盖度（`src/core/document/mask-types.ts:22`
 * 建模 `mode?: 'alpha' | 'luminance'`；Mask Editor 保存时写 `mode: 'luminance'` 的不透明灰度 PNG）。
 * 修复前 Rust brush 只改写 alpha 通道，于是在规范遮罩上：
 *   - `paint`：`alpha + (255 - alpha) * coverage` 在 alpha 恒为 255 时是**恒等变换**；
 *   - `restore`：current alpha 与 original alpha 相等时同样是恒等变换。
 * 真机（playground `?runtime=wasm`，修复前 WASM）在文档坐标 (360,260) 落笔 paint：
 *   mask 像素差分 **0 / 614400**、tree 图层 **0 / 725088**、maxDelta 0。
 *
 * 因此本 spec 的判据全部落在**通道本身**与**画布像素**上，且逐条可证伪：
 *   - paint/erase/restore 之后 Mask 资源的 **RGB 通道**必须变化，而 **alpha 必须零变化**
 *     （还原 Rust 改动 ⇒ alpha 变化/RGB 不变 ⇒ 断言失败）；
 *   - 规范遮罩必须保持**全不透明**（还原 Rust 改动 ⇒ erase 会写出透明像素 ⇒ 断言失败）；
 *   - 画布（Leafer tree 图层）必须出现肉眼级变化。
 *
 * Mask 缩略图（`img[alt="Mask preview"]`）呈现的就是 Mask 资源本身，因此对它的像素差分
 * 是“资源层是否真的被改写”的直接证据。
 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const MASK_THUMB = '[data-canvasforge-region="layers-panel"] img[alt="Mask preview"]'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'
const MODAL = '[data-canvasforge-region="mask-editor-modal"]'
const MAIN_LAYERS = 'xpath=//*[@data-canvasforge-region="layers-panel"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]'

type MaskBrushMode = 'paint' | 'erase' | 'restore' | 'refine'

interface PixelDiff {
  pixels: number
  rgbChanged: number
  alphaChanged: number
  maxDelta: number
  transparent: number
}

declare global {
  interface Window {
    __brushResult: {
      snapshots: Record<string, { width: number; height: number; data: Uint8ClampedArray }>
      snap: (key: string, target: 'mask' | 'tree') => Promise<boolean>
      diff: (key: string, target: 'mask' | 'tree') => Promise<PixelDiff | null>
    }
  }
}

/** 页面内插桩：只读地取样 Mask 缩略图与 Leafer tree 图层（索引 1）的画布。 */
async function installProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state = { snapshots: {} as Record<string, { width: number; height: number; data: Uint8ClampedArray }> }
    window.__brushResult = state as unknown as Window['__brushResult']

    const read = async (target: 'mask' | 'tree') => {
      if (target === 'mask') {
        const element = document.querySelector('[data-canvasforge-region="layers-panel"] img[alt="Mask preview"]') as HTMLImageElement | null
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
        // 空白快照绝不参与比较（否则会静默把“没画上”当成“没变化”）。
        let opaque = 0
        for (let index = 3; index < data.length; index += 4) if (data[index]! > 0) opaque += 1
        if (opaque === 0) return null
        return { width: canvas.width, height: canvas.height, data }
      }
      const canvas = [...document.querySelectorAll<HTMLCanvasElement>('[data-canvasforge-region="canvas-viewport"] canvas')][1]
      if (!canvas) return null
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) return null
      return { width: canvas.width, height: canvas.height, data: context.getImageData(0, 0, canvas.width, canvas.height).data }
    }

    window.__brushResult.snap = async (key, target) => {
      const record = await read(target)
      if (!record) return false
      state.snapshots[key] = { width: record.width, height: record.height, data: Uint8ClampedArray.from(record.data) }
      return true
    }
    window.__brushResult.diff = async (key, target) => {
      const before = state.snapshots[key]
      const after = await read(target)
      if (!before || !after) return null
      if (before.width !== after.width || before.height !== after.height) return null
      let rgbChanged = 0
      let alphaChanged = 0
      let transparent = 0
      let maxDelta = 0
      for (let index = 0; index < after.data.length; index += 4) {
        const rgbDelta = Math.max(
          Math.abs(before.data[index]! - after.data[index]!),
          Math.abs(before.data[index + 1]! - after.data[index + 1]!),
          Math.abs(before.data[index + 2]! - after.data[index + 2]!),
        )
        const alphaDelta = Math.abs(before.data[index + 3]! - after.data[index + 3]!)
        if (rgbDelta > 0) rgbChanged += 1
        if (alphaDelta > 0) alphaChanged += 1
        if (after.data[index + 3]! < 255) transparent += 1
        const delta = Math.max(rgbDelta, alphaDelta)
        if (delta > maxDelta) maxDelta = delta
      }
      return { pixels: after.data.length / 4, rgbChanged, alphaChanged, maxDelta, transparent }
    }
  })
}

async function openPlayground(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')
  await openPanel(page, 'canvasforge.builtin.masks')
  await waitForMaskThumbnail(page)
}

async function waitForMaskThumbnail(page: Page): Promise<void> {
  await page.waitForFunction((selector) => {
    const image = document.querySelector(selector) as HTMLImageElement | null
    return !!image && image.complete && image.naturalWidth > 0
  }, MASK_THUMB)
}

async function selectBrush(page: Page, mode: MaskBrushMode): Promise<void> {
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Brush', exact: true }).click()
  await page.locator('[data-canvasforge-brush-target="mask"]').click()
  await page.locator(`[data-canvasforge-mask-brush-mode="${mode}"]`).click()
  await page.waitForTimeout(300)
}

/** 文档坐标 → 屏幕坐标（Layer transform 为 x=160 / y=40，Mask 与图层同尺寸）。 */
async function documentPoint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const viewport = page.locator(VIEWPORT).first()
  await viewport.scrollIntoViewIfNeeded()
  const bounds = await viewport.boundingBox()
  if (!bounds) throw new Error('Canvas viewport is not visible')
  const [zoom, panX, panY] = (await viewport.getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { x: bounds.x + panX + x * zoom, y: bounds.y + panY + y * zoom }
}

async function dragStroke(page: Page, start: { x: number; y: number }, stepX: number, stepY: number, steps: number): Promise<void> {
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  for (let index = 1; index <= steps; index += 1) {
    await page.mouse.move(start.x + stepX * index, start.y + stepY * index)
  }
  await page.mouse.up()
}

/** 等一次真实绘制，避免在合成帧之前取样。 */
async function waitForPaint(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  }))
}

/** 一笔落定后的通用取证：资源与画布各自的像素差分。 */
async function measureStroke(
  page: Page,
  stroke: (start: { x: number; y: number }) => Promise<void>,
  point: { x: number; y: number },
): Promise<{ mask: PixelDiff; tree: PixelDiff }> {
  await page.evaluate(async () => {
    await window.__brushResult.snap('mask', 'mask')
    await window.__brushResult.snap('tree', 'tree')
  })
  await stroke(point)
  // 事务落定（主栈 Undo 变为可用）是处理器提交的确定性信号。
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 30_000 })
  // 再等“Mask 资源已被处理器改写”这一内容级后置条件；它只是等待，不是断言替代品——
  // 下面所有关于**通道**与**量级**的断言都是一次性取样，失败时不会被重试掩盖。
  await expect.poll(
    async () => {
      const diff = await page.evaluate(async () => window.__brushResult.diff('mask', 'mask'))
      return diff ? diff.rgbChanged + diff.alphaChanged : 0
    },
    { timeout: 30_000, message: 'Mask 资源必须被 Rust/WASM 处理器改写' },
  ).toBeGreaterThan(0)
  await waitForPaint(page)
  const result = await page.evaluate(async () => ({
    mask: await window.__brushResult.diff('mask', 'mask'),
    tree: await window.__brushResult.diff('tree', 'tree'),
  }))
  expect(result.mask, 'Mask 资源必须可取样').not.toBeNull()
  expect(result.tree, 'tree 图层必须可取样').not.toBeNull()
  return { mask: result.mask!, tree: result.tree! }
}

test.beforeEach(async ({ page }) => {
  await installProbe(page)
})

test('paints coverage into the luminance channel of an opaque mask and shows it on the canvas', async ({ page }) => {
  await openPlayground(page)
  await selectBrush(page, 'paint')
  // 文档坐标 (100,600) 落在 fixture 遮罩的**黑色**区域（主体之外）：亮度 0 → paint 应升到 255。
  const point = await documentPoint(page, 100, 600)
  const { mask, tree } = await measureStroke(page, async (start) => {
    await dragStroke(page, start, 6, 4, 20)
  }, point)

  // 1) 资源层：亮度被改写，alpha 一动不动（alpha 语义下 paint 在这里是恒等变换）。
  expect(mask.rgbChanged, 'paint 必须改写 RGB 亮度').toBeGreaterThan(1000)
  expect(mask.alphaChanged, 'paint 不得改写 alpha').toBe(0)
  expect(mask.maxDelta, '亮度变化必须是实质性的').toBeGreaterThan(100)
  // 2) 规范遮罩保持全不透明。
  expect(mask.transparent, '规范遮罩必须保持全不透明').toBe(0)
  // 3) 画布上肉眼级可见。
  expect(tree.rgbChanged, 'paint 结果必须出现在画布上').toBeGreaterThan(1500)
  expect(tree.maxDelta, '画布变化必须是肉眼级').toBeGreaterThan(40)
})

test('erases coverage from the luminance channel and keeps the mask fully opaque', async ({ page }) => {
  await openPlayground(page)
  await selectBrush(page, 'erase')
  // 文档坐标 (360,260) 落在 fixture 遮罩的**白色**主体上：亮度 255 → erase 应降到 0。
  const point = await documentPoint(page, 360, 260)
  const { mask, tree } = await measureStroke(page, async (start) => {
    await dragStroke(page, start, 6, 4, 20)
  }, point)

  expect(mask.rgbChanged, 'erase 必须改写 RGB 亮度').toBeGreaterThan(1000)
  expect(mask.alphaChanged, 'erase 不得改写 alpha（否则遮罩不再是不透明灰度）').toBe(0)
  expect(mask.transparent, 'erase 之后遮罩必须仍然全不透明').toBe(0)
  expect(tree.rgbChanged, 'erase 结果必须出现在画布上').toBeGreaterThan(4000)
  expect(tree.maxDelta, '画布变化必须是肉眼级').toBeGreaterThan(40)
})

test('restores the original luminance after a mask editor edit', async ({ page }) => {
  await openPlayground(page)
  // 先用 Mask Editor 把遮罩改成“与原图不同亮度、但全不透明”的状态，
  // 这样 restore 的目标（originalAssetId）与当前遮罩的亮度不同、alpha 相同。
  await page.locator(MAIN_LAYERS).locator('.canvasforge-layer-mask-cell').dblclick()
  const modal = page.locator(MODAL)
  await expect(modal).toBeVisible()
  const dialog = modal.getByRole('dialog', { name: /Mask Editor/ })
  await expect(dialog.locator('[data-canvasforge-region="canvas-viewport"] canvas').first()).toBeVisible()

  await dialog.getByRole('button', { name: 'Rectangle', exact: true }).click()
  const editorViewport = dialog.locator('[data-canvasforge-region="canvas-viewport"]')
  const editorBounds = await editorViewport.boundingBox()
  if (!editorBounds) throw new Error('Mask Editor viewport is not visible')
  const [zoom, panX, panY] = (await editorViewport.getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  const rectWidth = 200
  const rectHeight = 150
  const rectStart = {
    x: editorBounds.x + panX + ((960 - rectWidth) / 2) * zoom,
    y: editorBounds.y + panY + ((640 - rectHeight) / 2) * zoom,
  }
  await page.mouse.move(rectStart.x, rectStart.y)
  await page.mouse.down()
  await page.mouse.move(rectStart.x + rectWidth * zoom, rectStart.y + rectHeight * zoom, { steps: 5 })
  await page.mouse.up()
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true')
  await dialog.locator('[data-canvasforge-action="mask-editor-save"]').click()
  await expect(modal).toHaveCount(0, { timeout: 30_000 })
  await waitForMaskThumbnail(page)
  await expect(page.locator('[data-canvasforge-region="masks-panel"]')).toHaveAttribute('data-mask-mode', 'luminance')

  await selectBrush(page, 'restore')
  // 文档坐标 (560,300) ↔ 遮罩局部 (400,260)：Mask Editor 画出的矩形把该处从白色主体
  // 改成了灰色（实测 255 → 122），restore 必须把它拉回原图的 255。
  const point = await documentPoint(page, 560, 300)
  const { mask, tree } = await measureStroke(page, async (start) => {
    await dragStroke(page, start, 6, 4, 12)
  }, point)

  expect(mask.rgbChanged, 'restore 必须把亮度拉回原图').toBeGreaterThan(2000)
  expect(mask.alphaChanged, 'restore 不得改写 alpha').toBe(0)
  expect(mask.transparent, '规范遮罩必须保持全不透明').toBe(0)
  expect(tree.rgbChanged, 'restore 结果必须出现在画布上').toBeGreaterThan(2000)
  expect(tree.maxDelta, '画布变化必须是肉眼级').toBeGreaterThan(40)
})
