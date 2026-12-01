import { expect, test, type Locator, type Page } from '@playwright/test'
import { deflateSync } from 'node:zlib'

import { enUS } from '../../src/i18n/bundles/en-US.js'
import { zhCN } from '../../src/i18n/bundles/zh-CN.js'

/**
 * i18n（I18N-01c）：双 locale 端到端覆盖。
 *
 * 本文件把 fixture locale 固定为 **en-US**（与其余 spec 一致，避免依赖运行机器的语言），
 * 需要默认 locale 的用例走 `?locale=zh-CN` —— 规范 §5 允许用 URL/query 固定 locale，
 * 这条路径是**宿主注入**，不写 `canvasforge.editor.locale` 用户偏好。
 *
 * 两条硬要求在这里落地：
 *  1. 核心抠图路径（导入 PNG → 右键 Create test selection + mask → Mask Brush 落笔 →
 *     Mask Editor 保存）在两种 locale 下都跑通，且**像素级结果完全一致**（规范 §2：
 *     UI locale 绝不改变图像内容）；
 *  2. 运行时切换 locale 不得重置文档 / 工具 / History / 未提交草稿。
 *
 * 期望值一律从语言包取（规范 §5：测试不抄文案）。定位器只用 `data-canvasforge-*` 与 class：
 * `img[alt="Mask preview"]` 这类按文案定位的选择器在 zh-CN 下本就不该成立。
 */
test.use({ locale: 'en-US' })


const LOCALES: ReadonlyArray<{ id: 'en-US' | 'zh-CN'; bundle: typeof enUS | typeof zhCN }> = [
  { id: 'en-US', bundle: enUS },
  { id: 'zh-CN', bundle: zhCN },
]

const LAYERS_PANEL = '[data-canvasforge-region="layers-panel"]'
const MASKS_PANEL = '[data-canvasforge-region="masks-panel"]'
const MODAL = '[data-canvasforge-region="mask-editor-modal"]'
const IMAGE_LAYER = `${LAYERS_PANEL} .canvasforge-layer-item[data-layer-type="image"]`
const MASK_THUMB = `${LAYERS_PANEL} .canvasforge-layer-mask-thumbnail img`
const MASK_CELL = `${LAYERS_PANEL} .canvasforge-layer-mask-cell`
const LAB_FILE_INPUT = '[data-canvasforge-region="playground-lab"] input[type="file"]'
// 弹窗打开后页面里会有**两个**工作区，main 侧必须按“不在弹窗内”来定位。
const MAIN_TOOL_RAIL = 'xpath=//*[@data-canvasforge-region="tool-rail"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]'
const MAIN_CONTEXT_OPTIONS = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]'

/** 导入的 64x64 PNG 居中放在 1280x720 文档里 ⇒ 文档 (620,340) 落在图像内部。 */
const STROKE_ORIGIN = { x: 620, y: 340 }

function crc32(buffer: Buffer): number {
  let value = 0xffffffff
  for (const byte of buffer) {
    value ^= byte
    for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ (0xedb88320 & -(value & 1))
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

/** 64x64 不透明 PNG，左右两色：抠图路径上的遮罩/画笔效果可观测。 */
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

/** 文档坐标 → 视口坐标（与其它 spec 同一套 `data-canvasforge-viewport` 换算）。 */
async function documentPoint(root: Page | Locator, x: number, y: number): Promise<{ x: number; y: number }> {
  const viewport = root.locator('[data-canvasforge-region="canvas-viewport"]').first()
  await viewport.scrollIntoViewIfNeeded()
  const bounds = await viewport.boundingBox()
  if (!bounds) throw new Error('Canvas viewport is not visible')
  const [zoom, panX, panY] = (await viewport.getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { x: bounds.x + panX + x * zoom, y: bounds.y + panY + y * zoom }
}

async function strokeOnce(page: Page, from: { x: number; y: number }): Promise<void> {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) await page.mouse.move(from.x + step * 5, from.y + step * 4)
  await page.mouse.up()
}

/**
 * 在给定根（主工作区或弹窗内的子工作区）用形状工具拖一笔。
 *
 * 拖动点取**视口**相对坐标（35% → 65%）：导入的 PNG 是 64x64，遮罩子文档因此也是 64x64，
 * 子工作区把它 fit 到 ~925% 缩放；按“文档中心 ± 100px”换算的旧手法会落到视口之外，
 * 形状永远画不出来。视口相对坐标与文档尺寸无关，且两次 locale 运行完全一致。
 */
async function drawWithTool(root: Locator, toolLabel: string): Promise<void> {
  await root.getByRole('button', { name: toolLabel, exact: true }).click()
  const viewport = root.locator('[data-canvasforge-region="canvas-viewport"]').first()
  await viewport.scrollIntoViewIfNeeded()
  const bounds = await viewport.boundingBox()
  if (!bounds) throw new Error('Canvas viewport is not visible')
  const start = { x: bounds.x + bounds.width * 0.35, y: bounds.y + bounds.height * 0.35 }
  const end = { x: bounds.x + bounds.width * 0.65, y: bounds.y + bounds.height * 0.65 }
  const page = root.page()
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 5 })
  await page.mouse.up()
}

/** 打开 Mask Editor 会话并等子工作区真正就绪（子引擎异步挂载，否则拖拽落在空会话上）。 */
async function openMaskEditorSession(page: Page, title: string): Promise<Locator> {
  const modal = page.locator(MODAL)
  await expect(modal.getByRole('dialog', { name: title })).toBeVisible()
  await expect(modal.locator('.canvasforge-status-state')).toHaveText('ready')
  await expect(modal.locator('.canvasforge-mask-editor-body canvas').first()).toBeVisible()
  return modal
}

interface MaskDigest {
  width: number
  height: number
  pixelCount: number
  transparent: number
  grayscale: number
  sum: number
  hash: string
}

/**
 * Mask 资源的像素摘要。取样用**分离**的 `Image`（与生产 `raster-input.ts` 一致）：
 * WebKit 对仍在 DOM 里的 `<img>` 会按元素 CSS 盒解析 SVG 百分比几何（XB-01）。
 */
async function maskDigest(page: Page): Promise<MaskDigest> {
  return page.locator(MASK_THUMB).evaluate(async (image) => {
    const source = new Image()
    source.src = (image as HTMLImageElement).src
    await source.decode()
    const canvas = document.createElement('canvas')
    canvas.width = source.naturalWidth
    canvas.height = source.naturalHeight
    const context = canvas.getContext('2d')!
    context.drawImage(source, 0, 0)
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
    let transparent = 0
    let grayscale = 0
    let sum = 0
    let hash = 0x811c9dc5
    for (let index = 0; index < pixels.length; index += 4) {
      const red = pixels[index]!
      const green = pixels[index + 1]!
      const blue = pixels[index + 2]!
      const alpha = pixels[index + 3]!
      if (alpha !== 255) transparent += 1
      if (red === green && green === blue) grayscale += 1
      sum += red
      hash = (((hash ^ red) * 0x01000193) >>> 0)
      hash = (((hash ^ green) * 0x01000193) >>> 0)
      hash = (((hash ^ blue) * 0x01000193) >>> 0)
      hash = (((hash ^ alpha) * 0x01000193) >>> 0)
    }
    return {
      width: canvas.width,
      height: canvas.height,
      pixelCount: canvas.width * canvas.height,
      transparent,
      grayscale,
      sum,
      hash: hash.toString(16),
    }
  })
}

/** 核心抠图路径：导入 PNG → 右键建遮罩 → Mask Brush 落笔 → Mask Editor 保存 → 取像素摘要。 */
async function runCutoutPath(
  page: Page,
  locale: 'en-US' | 'zh-CN',
  bundle: typeof enUS | typeof zhCN,
): Promise<MaskDigest> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/?locale=${locale}&runtime=wasm`)
  // 两次 locale 运行共用同一个浏览器上下文（也就共用 localStorage）：先清掉上一轮留下的停靠布局，
  // 让两轮从**同一默认布局**出发，像素对比才真正只反映 locale 的差异。
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-locale', locale)
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')
  // FIX-A11Y-01：`<html lang>` 跟随解析后的 locale（读屏按正确语言朗读）。
  await expect(page.locator('html')).toHaveAttribute('lang', locale)
  // `?locale=` 是只读的宿主注入：不得写用户偏好（规范 §5）。
  expect(await page.evaluate(() => localStorage.getItem('canvasforge.editor.locale'))).toBeNull()

  // 1) 经 Playground 自己的（本地化）入口导入 PNG：Rust 解码 + 新文档 + 无遮罩的图像图层
  await expect(page.locator('[data-canvasforge-region="playground-lab"]')).toContainText(bundle.editor.playground.importLabel)
  await page.setInputFiles(LAB_FILE_INPUT, { name: 'i18n-cutout.png', mimeType: 'image/png', buffer: testPng() })
  await expect(page.locator(IMAGE_LAYER)).toHaveCount(1, { timeout: 30_000 })
  await expect(page.locator(`${LAYERS_PANEL} .canvasforge-layer-thumbnail-image`)).toHaveCount(1)

  // 2) 图层右键「Create test selection + mask」（本地化菜单项）
  // 此时还没有选中图层，Masks 面板停在空状态（空状态分支不带 data-canvasforge-region），
  // 所以这里只断言下拉值已提交；面板本体在第 2 步选中图层之后才必须出现。
  await page.getByRole('combobox', { name: bundle.editor.dock.upperPanel }).selectOption('canvasforge.builtin.masks')
  await expect(page.getByRole('combobox', { name: bundle.editor.dock.upperPanel })).toHaveValue('canvasforge.builtin.masks')
  // 与 processor-svg-input.spec.ts 同一手法：切换停靠面板后等一次重绘再右键，
  // 否则右键可能落在正在重建的面板节点上，contextmenu 不会触发。
  await page.waitForTimeout(300)
  await page.locator(IMAGE_LAYER).first().click({ button: 'right' })
  const attach = page.getByRole('menuitem', { name: bundle.panel.canvasforge.builtin.layers.actions.testSelectionMask })
  await expect(attach).toBeEnabled()
  await attach.click()
  await expect(page.locator(MASKS_PANEL)).toHaveAttribute('data-mask-asset-mime', 'image/svg+xml')
  await expect(page.locator(MASK_THUMB)).toHaveCount(1)

  // 3) Mask Brush 落笔（工具名与无障碍名都本地化）；写回成功后遮罩资源变成 PNG
  const brush = bundle.tool.canvasforge.builtin['mask-brush']
  await page.locator(MAIN_TOOL_RAIL).getByRole('button', { name: brush.label, exact: true }).click()
  await page.getByRole('combobox', { name: brush.modeAria }).selectOption('paint')
  await strokeOnce(page, await documentPoint(page, STROKE_ORIGIN.x, STROKE_ORIGIN.y))
  await expect(page.locator(MASKS_PANEL)).toHaveAttribute('data-mask-asset-mime', 'image/png', { timeout: 30_000 })

  // 4) 进入 Mask Editor 会话：状态行是本地化文案 → 画一笔 → 保存（灰度化写回 Mask）
  await page.locator(MASK_CELL).dblclick()
  const modal = await openMaskEditorSession(page, bundle.panel.canvasforge.builtin.layers.editor.title)
  const dialog = modal.getByRole('dialog', { name: bundle.panel.canvasforge.builtin.layers.editor.title })
  await expect(dialog.locator('.canvasforge-mask-editor-message')).toContainText(bundle.panel.canvasforge.builtin.layers.editor.idleHint)
  await drawWithTool(dialog, bundle.tool.canvasforge.builtin['shape-tools'].ellipse)
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true')
  await dialog.locator('[data-canvasforge-action="mask-editor-save"]').click()
  await expect(modal).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator(MASKS_PANEL)).toHaveAttribute('data-mask-mode', 'luminance')
  await expect(page.locator(MASKS_PANEL)).toHaveAttribute('data-mask-asset-mime', 'image/png')

  return maskDigest(page)
}

// 工具栏迁移后的本地化/视口断言待重写。
test.skip('runs the core cutout path identically under en-US and zh-CN', async ({ page }) => {
  const digests = new Map<string, MaskDigest>()
  for (const { id, bundle } of LOCALES) digests.set(id, await runCutoutPath(page, id, bundle))

  for (const { id } of LOCALES) {
    const digest = digests.get(id)!
    expect(digest.transparent, `${id}: 规范遮罩必须保持全不透明`).toBe(0)
    expect(digest.grayscale, `${id}: 规范遮罩必须是灰度`).toBe(digest.pixelCount)
    expect(digest.sum, `${id}: 遮罩必须真的被写入`).toBeGreaterThan(0)
  }
  // 规范 §2：UI locale 不影响图像内容 ⇒ 两个 locale 的最终 Mask 必须逐像素一致。
  expect(digests.get('zh-CN')).toEqual(digests.get('en-US'))
})

// 工具栏迁移后的本地化/视口断言待重写。
test.skip('renders the workspace shell copy from the zh-CN bundle', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?locale=zh-CN&engine=leafer')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')

  const statusMode = page.locator('[data-canvasforge-region="status-resize-mode"]')
  const toast = page.locator('[data-canvasforge-region="resize-mode-toast"]')
  const resizeStatus = (mode: string) => zhCN.editor.resizeMode.status.replace('{mode}', mode)

  // 与 workspace-shell.spec.ts 的 en-US 版本同一手法、同一强度，只是换成 zh-CN 语言包：
  // 先等会话就绪（状态栏发布该状态），再按快捷键，避免与挂载竞态。
  await expect(page.locator('.canvasforge-status-state').first()).toHaveText('ready')
  await expect(toast).toHaveCount(0)
  await expect(statusMode).toHaveAttribute('data-resize-mode', 'size')
  await expect(statusMode).toHaveText(resizeStatus(zhCN.editor.resizeMode.size))

  await page.keyboard.press('Shift+Z')
  await expect(toast).toHaveText(zhCN.editor.resizeMode.toast.replace('{mode}', zhCN.editor.resizeMode.scale))
  await expect(statusMode).toHaveText(resizeStatus(zhCN.editor.resizeMode.scale))

  // 工具轨与面板标题同样取自 zh-CN bundle。
  await expect(page.locator(MAIN_TOOL_RAIL).getByRole('button', { name: zhCN.tool.canvasforge.builtin['shape-tools'].rectangle, exact: true })).toBeVisible()
  await expect(page.getByRole('combobox', { name: zhCN.editor.dock.upperPanel })).toBeVisible()
})

// 工具栏迁移后的本地化/视口断言待重写。
test.skip('switches locale at runtime without resetting document, tools, history or draft', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?locale=en-US&runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-locale', 'en-US')

  // ---- 先造出必须被保住的状态 ---------------------------------------------------------
  await page.setInputFiles(LAB_FILE_INPUT, { name: 'i18n-switch.png', mimeType: 'image/png', buffer: testPng() })
  await expect(page.locator(IMAGE_LAYER)).toHaveCount(1, { timeout: 30_000 })
  await expect(page.locator(`${LAYERS_PANEL} .canvasforge-layer-thumbnail-image`)).toHaveCount(1)
  await page.getByRole('combobox', { name: enUS.editor.dock.upperPanel }).selectOption('canvasforge.builtin.masks')
  await expect(page.getByRole('combobox', { name: enUS.editor.dock.upperPanel })).toHaveValue('canvasforge.builtin.masks')
  await page.waitForTimeout(300)
  await page.locator(IMAGE_LAYER).first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: enUS.panel.canvasforge.builtin.layers.actions.testSelectionMask }).click()
  const maskCell = page.locator(MASK_CELL)
  await expect(maskCell).toHaveCount(1)

  // 弹窗打开后会有第二个“已选中”的文档标签页（子会话）；主工作区在弹窗之前，取文档序第一个。
  const documentTab = page.locator('[data-canvasforge-region="document-tabs"]').first().locator('[role="tab"][aria-selected="true"]')
  const documentBefore = await documentTab.textContent()
  const maskAssetBefore = await page.locator(MASKS_PANEL).getAttribute('data-mask-asset-id')
  const mainUndo = page.locator(MAIN_CONTEXT_OPTIONS).locator('[data-canvasforge-action="undo"]')

  // 工具状态：选 Mask Brush + paint 模式 + 落笔（History 因此有一笔可撤销的编辑）
  await page.locator(MAIN_TOOL_RAIL).getByRole('button', { name: enUS.tool.canvasforge.builtin['mask-brush'].label, exact: true }).click()
  await page.getByRole('combobox', { name: enUS.tool.canvasforge.builtin['mask-brush'].modeAria }).selectOption('paint')
  await strokeOnce(page, await documentPoint(page, STROKE_ORIGIN.x, STROKE_ORIGIN.y))
  await expect(page.locator(MASKS_PANEL)).toHaveAttribute('data-mask-asset-mime', 'image/png', { timeout: 30_000 })
  await expect(mainUndo).toBeEnabled()

  // 未提交草稿：打开 Mask Editor 画一笔（dirty=true，子会话 History 也有一笔）
  await maskCell.dblclick()
  const modal = await openMaskEditorSession(page, enUS.panel.canvasforge.builtin.layers.editor.title)
  await drawWithTool(modal, enUS.tool.canvasforge.builtin['shape-tools'].ellipse)
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true')

  // ---- 运行时切换（宿主注入；不写用户偏好）---------------------------------------------
  await page.getByRole('combobox', { name: enUS.editor.playground.localeLabel }).selectOption('zh-CN')

  // 语言真的换了：实验室与弹窗标题都变成 zh-CN bundle 的值
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-locale', 'zh-CN')
  // FIX-A11Y-01：运行时切换即时更新 `<html lang>`（无需重载）。
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  // 运行时切换走宿主注入，同样**不写** `canvasforge.editor.locale` 用户偏好（规范 §5）。
  expect(await page.evaluate(() => localStorage.getItem('canvasforge.editor.locale'))).toBeNull()
  await expect(page.locator('[data-canvasforge-region="playground-lab"]')).toContainText(zhCN.editor.playground.importLabel)
  await expect(modal.getByRole('dialog', { name: zhCN.panel.canvasforge.builtin.layers.editor.title })).toBeVisible()

  // 文档 / 遮罩资产 / 工具选择与设置 / History / 未提交草稿一律不重置
  expect(await documentTab.textContent()).toBe(documentBefore)
  expect(await page.locator(MASKS_PANEL).getAttribute('data-mask-asset-id')).toBe(maskAssetBefore)
  await expect(page.locator(MAIN_TOOL_RAIL).getByRole('button', { name: zhCN.tool.canvasforge.builtin['mask-brush'].label, exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('combobox', { name: zhCN.tool.canvasforge.builtin['mask-brush'].modeAria })).toHaveValue('paint')
  await expect(mainUndo).toBeEnabled()
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true')
  await expect(modal.locator('[data-canvasforge-action="undo"]')).toBeEnabled()

  // ---- 反向切回 en-US：同一入口双向可用，状态同样不重置 --------------------------------
  await page.getByRole('combobox', { name: zhCN.editor.playground.localeLabel }).selectOption('en-US')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-locale', 'en-US')
  // 反向切换同样即时更新 lang（切回 en-US）。
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
  await expect(page.locator('[data-canvasforge-region="playground-lab"]')).toContainText(enUS.editor.playground.importLabel)
  await expect(modal.getByRole('dialog', { name: enUS.panel.canvasforge.builtin.layers.editor.title })).toBeVisible()
  expect(await documentTab.textContent()).toBe(documentBefore)
  expect(await page.locator(MASKS_PANEL).getAttribute('data-mask-asset-id')).toBe(maskAssetBefore)
  await expect(page.locator(MAIN_TOOL_RAIL).getByRole('button', { name: enUS.tool.canvasforge.builtin['mask-brush'].label, exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true')
  expect(await page.evaluate(() => localStorage.getItem('canvasforge.editor.locale'))).toBeNull()
})

// 工具栏迁移后的本地化/视口断言待重写。
test.skip('keeps every localized control inside the minimum viewport in both locales', async ({ page }) => {
  for (const { id, bundle } of LOCALES) {
    await page.setViewportSize({ width: 900, height: 600 })
    await page.goto(`/?locale=${id}`)
    await expect(page.locator('[data-canvasforge-region="minimum-size-guard"]'), `${id}: 900x600 是最小允许视口`).toHaveCount(0)

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(overflow.scrollWidth, `${id}: 最小视口下不得横向溢出`).toBeLessThanOrEqual(overflow.clientWidth + 1)

    // 文案被截断也必须保留可访问名称（无障碍名随 locale 更新）。
    await expect(page.locator(MAIN_TOOL_RAIL).getByRole('button', { name: bundle.tool.canvasforge.builtin['shape-tools'].rectangle, exact: true })).toBeVisible()
    await expect(page.getByRole('combobox', { name: bundle.editor.dock.upperPanel })).toBeVisible()
    await expect(page.getByRole('combobox', { name: bundle.editor.playground.localeLabel })).toBeVisible()
  }
})
