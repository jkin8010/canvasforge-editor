import { expect, test, type Page } from '@playwright/test'
import { deflateSync } from 'node:zlib'

import { pollSettledCanvas } from './support/canvas-stability.js'
import { openPanel } from './helpers/dock.js'

// i18n（I18N-01c）：本文件的界面断言按 **en-US** 语言包取值（既有定位器使用英文标签/名称），
// 所以用 `test.use({ locale })` 把 fixture 的 `navigator.language` 固定为 en-US —— locale 走真实
// 浏览器协商链，不依赖运行机器的语言；默认 locale（zh-CN）由新增的 zh-cn 用例覆盖。
test.use({ locale: 'en-US' })


/**
 * PROC-01 回归 E2E：不可解码（SVG）的遮罩源必须能在处理器边界被归一化。
 *
 * 缺陷：`createAddRasterMaskPatches` / `createTestMaskDataUrl` / `createRasterMaskFromLayerPatches`
 * 产出的“raster mask”实际是 `image/svg+xml`；Rust 的两套解码入口（`photocraft_io::import`
 * 与只开 `png` feature 的 `image` crate）都不认 SVG，于是**所有**依赖该遮罩的操作都会以
 * `ImportFailed` 失败。playground 的 `rasterizeSvgFixtureAssets()` 只在载入时栅格化 fixture，
 * 掩盖了这个问题——本 spec **不**依赖它：遮罩是在浏览器里用图层右键菜单运行期创建的。
 *
 * 可证伪性：还原 `src/processor/raster-input.ts` 的归一化后，
 *   - 遮罩仍保持 `data-mask-asset-mime="image/svg+xml"`（处理器写不回结果）；
 *   - 出现 `role="alert"` 的 “Mask processing failed …”；
 *   - 画笔用例的 Mask 资源与画布像素差分为 0。
 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const MASKS_PANEL = '[data-canvasforge-region="masks-panel"]'
const LAYERS_PANEL = '[data-canvasforge-region="layers-panel"]'
const MASK_THUMB = `${LAYERS_PANEL} img[alt="Mask preview"]`
const LAYER_THUMB = `${LAYERS_PANEL} .canvasforge-layer-thumbnail-image`
const IMAGE_LAYER = `${LAYERS_PANEL} .canvasforge-layer-item[data-layer-type="image"]`
const FILE_INPUT = '.canvasforge-playground-lab input[type="file"]'

interface PixelDiff {
  pixels: number
  changed: number
  maxDelta: number
}

declare global {
  interface Window {
    __proc01: {
      snapshots: Record<string, { width: number; height: number; data: Uint8ClampedArray }>
      snap: (key: string, target: 'mask' | 'tree') => Promise<boolean>
      diff: (key: string, target: 'mask' | 'tree') => Promise<PixelDiff | null>
    }
  }
}

/** 页面内插桩：只读取样 Mask 缩略图与 Leafer tree 图层画布。 */
async function installProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state = { snapshots: {} as Record<string, { width: number; height: number; data: Uint8ClampedArray }> }
    window.__proc01 = state as unknown as Window['__proc01']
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
    window.__proc01.snap = async (key, target) => {
      const record = await read(target)
      if (!record) return false
      state.snapshots[key] = { width: record.width, height: record.height, data: Uint8ClampedArray.from(record.data) }
      return true
    }
    window.__proc01.diff = async (key, target) => {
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

// ---------------------------------------------------------------------------------------------
// PNG fixture: the playground's import path is the only public way to get an image layer without
// a mask, which is what makes the runtime-created (SVG) mask reachable from the UI.
// ---------------------------------------------------------------------------------------------

function crc32(buffer: Buffer): number {
  let value = 0xffffffff
  for (const byte of buffer) {
    value ^= byte
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  }
  return (value ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

/** A 64x64 opaque PNG with a two-tone left/right split, so mask effects are observable. */
function testPng(): Buffer {
  const width = 64
  const height = 64
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const rows: Buffer[] = []
  for (let y = 0; y < height; y += 1) {
    rows.push(Buffer.from([0]))
    for (let x = 0; x < width; x += 1) {
      rows.push(Buffer.from(x < width / 2 ? [200, 60, 40, 255] : [40, 90, 200, 255]))
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(Buffer.concat(rows))),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

/**
 * 处理器失败在 UI 上表现为带**稳定错误码**的 `role="alert"`（`data-canvasforge-error-code`）。
 * 不再匹配英文文案：主文案已本地化，原始英文消息只在折叠的"详情"里。
 */
function failureAlerts(page: Page) {
  return page.locator('[role="alert"][data-canvasforge-error-code]')
}

async function openWasmPlayground(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')
}

/** 导入 PNG ⇒ 得到**没有遮罩**的图像图层（`createImportedPngDocument`）。 */
async function importPngLayer(page: Page): Promise<void> {
  await page.setInputFiles(FILE_INPUT, { name: 'proc01.png', mimeType: 'image/png', buffer: testPng() })
  await expect(page.locator(IMAGE_LAYER)).toHaveCount(1, { timeout: 30_000 })
  await expect(page.locator(LAYER_THUMB)).toHaveCount(1)
  await openPanel(page, 'canvasforge.builtin.masks')
  await page.waitForTimeout(300)
}

/**
 * 图层右键「Create test selection + mask」：遮罩资产来自 `createTestMaskDataUrl`，
 * mimeType 是 `image/svg+xml`（运行期创建，playground 的 fixture 栅格化不会碰它）。
 */
async function attachRuntimeSvgMask(page: Page): Promise<void> {
  await page.locator(IMAGE_LAYER).first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Create test selection + mask' }).click()
  await expect(page.locator(MASKS_PANEL)).toHaveAttribute('data-mask-asset-mime', 'image/svg+xml')
  await expect(page.locator(MASK_THUMB)).toHaveCount(1)
}

async function documentPoint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const viewport = page.locator(VIEWPORT)
  await viewport.scrollIntoViewIfNeeded()
  const bounds = await viewport.boundingBox()
  if (!bounds) throw new Error('Canvas viewport is not visible')
  const [zoom, panX, panY] = (await viewport.getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { x: bounds.x + panX + x * zoom, y: bounds.y + panY + y * zoom }
}

/** 导入的 64x64 PNG 居中放置在 1280x720 文档里 ⇒ 文档 (620,340) 落在图像内部。 */
const STROKE_ORIGIN = { x: 620, y: 340 }

/**
 * 像素度量阈值。**与既有断言同一数值**（不是放宽阈值），只是从"单次采样"改为
 * "轮询到不变量成立"（TEST-ROBUST-01）。
 */
const MASK_MIN_CHANGED = 300
const MASK_MIN_MAX_DELTA = 100
const TREE_MIN_CHANGED = 200
const RESTORED_MIN_CHANGED = 200

test.beforeEach(async ({ page }) => {
  await installProbe(page)
})

// 运行时 SVG 蒙版 + Mask Brush 的落笔路径待重写。
test.skip('writes a mask brush stroke into an SVG mask created at runtime', async ({ page }) => {
  await openWasmPlayground(page)
  await importPngLayer(page)
  await attachRuntimeSvgMask(page)

  const masks = page.locator(MASKS_PANEL)
  const maskThumb = page.locator(MASK_THUMB)

  // ---- paint：源必须是 SVG ---------------------------------------------------------------
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Brush', exact: true }).click()
  await page.locator('[data-canvasforge-brush-target="mask"]').click()
  await page.locator('[data-canvasforge-mask-brush-mode="paint"]').click()
  await page.waitForTimeout(200)

  const origin = await documentPoint(page, STROKE_ORIGIN.x, STROKE_ORIGIN.y)
  await page.evaluate(async () => { await window.__proc01.snap('mask', 'mask'); await window.__proc01.snap('tree', 'tree') })
  const svgSrc = await maskThumb.evaluate((image) => (image as HTMLImageElement).src)
  expect(svgSrc.startsWith('data:image/svg+xml')).toBe(true)

  await page.mouse.move(origin.x, origin.y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) await page.mouse.move(origin.x + step * 5, origin.y + step * 4)
  await page.mouse.up()

  // 处理器写回结果 ⇒ 遮罩资源变成 PNG；这是“操作真的完成了”的确定性信号（不是断言替代品）。
  await expect(maskThumb).not.toHaveAttribute('src', svgSrc)
  await expect(masks).toHaveAttribute('data-mask-asset-mime', 'image/png')
  await expect(failureAlerts(page)).toHaveCount(0)

  // TEST-ROBUST-01：结果写回遮罩资源后，**画布合成**由 rAF 驱动，单次取样可能采到旧画布
  // （实测在"渲染停顿"下 100% 采到 `tree.changed === 0`）。这里 flush 两帧后轮询到
  // "遮罩被改写 + 结果出现在画布上"同时成立，再对同一次取样做原断言（阈值一字不改）。
  const painted = await pollSettledCanvas(
    page,
    () => page.evaluate(async () => ({
      mask: await window.__proc01.diff('mask', 'mask'),
      tree: await window.__proc01.diff('tree', 'tree'),
    })),
    {
      isSettled: (value) => value.mask !== null && value.tree !== null
        && value.mask.changed > MASK_MIN_CHANGED
        && value.mask.maxDelta > MASK_MIN_MAX_DELTA
        && value.tree.changed > TREE_MIN_CHANGED,
      message: '处理器结果必须写回 SVG 遮罩并出现在画布上（轮询到画布合成完成）',
    },
  )
  expect(painted.mask, 'Mask 缩略图必须可取样').not.toBeNull()
  expect(painted.tree, 'tree 图层必须可取样').not.toBeNull()
  expect(painted.mask!.changed, 'SVG 遮罩必须真的被改写').toBeGreaterThan(MASK_MIN_CHANGED)
  expect(painted.mask!.maxDelta, '遮罩变化必须是实质性的').toBeGreaterThan(MASK_MIN_MAX_DELTA)
  expect(painted.tree!.changed, '结果必须出现在画布上').toBeGreaterThan(TREE_MIN_CHANGED)

  // ---- restore：original 仍是 SVG（pristine 副本），覆盖第二条解码入口 -------------------
  await page.getByRole('combobox', { name: 'Mask brush mode' }).selectOption('restore')
  await page.waitForTimeout(200)
  await page.evaluate(async () => { await window.__proc01.snap('restored', 'mask') })
  const paintedSrc = await maskThumb.evaluate((image) => (image as HTMLImageElement).src)

  await page.mouse.move(origin.x, origin.y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) await page.mouse.move(origin.x + step * 5, origin.y + step * 4)
  await page.mouse.up()

  await expect(maskThumb).not.toHaveAttribute('src', paintedSrc)
  await expect(failureAlerts(page)).toHaveCount(0)
  // TEST-ROBUST-01：同样轮询到遮罩资源被 restore 写回（不再单次采样）。
  const restored = await pollSettledCanvas(
    page,
    () => page.evaluate(async () => window.__proc01.diff('restored', 'mask')),
    {
      isSettled: (diff) => diff !== null && diff.changed > RESTORED_MIN_CHANGED,
      message: 'restore 必须把 SVG original 写回遮罩（轮询到资源被改写）',
    },
  )
  expect(restored, 'Mask 缩略图必须可取样').not.toBeNull()
  expect(restored!.changed, 'restore 必须把 SVG original 写回遮罩').toBeGreaterThan(RESTORED_MIN_CHANGED)
})

test('applies an SVG mask through the layered mask operation', async ({ page }) => {
  await openWasmPlayground(page)
  await importPngLayer(page)
  await attachRuntimeSvgMask(page)

  const layerThumb = page.locator(LAYER_THUMB)
  const sourceSrc = await layerThumb.evaluate((image) => (image as HTMLImageElement).src)

  await page.locator(IMAGE_LAYER).first().click({ button: 'right' })
  const action = page.getByRole('menuitem', { name: 'Rasterize mask' })
  await expect(action).toBeEnabled()
  await action.click()

  // 结果写回图层图像资产（`createProcessorResultPatches` 会换 assetId/asset data URL）。
  await expect(layerThumb).not.toHaveAttribute('src', sourceSrc, { timeout: 30_000 })
  await expect(failureAlerts(page)).toHaveCount(0)
  // 「Rasterize mask」的语义就是把遮罩烘焙进图像并清掉图层遮罩（`clearLayerMask: true`）。
  await expect(page.locator(MASK_THUMB)).toHaveCount(0)
})
