import { expect, test, type Page } from '@playwright/test'

import { pollSettledCanvas } from './support/canvas-stability.js'
import { openPanel } from './helpers/dock.js'

// i18n（I18N-01c）：本文件的界面断言按 **en-US** 语言包取值（既有定位器使用英文标签/名称），
// 所以用 `test.use({ locale })` 把 fixture 的 `navigator.language` 固定为 en-US —— locale 走真实
// 浏览器协商链，不依赖运行机器的语言；默认 locale（zh-CN）由新增的 zh-cn 用例覆盖。
test.use({ locale: 'en-US' })

/**
 * MASK-BRUSH-01 回归 E2E：遮罩画笔（Mask Brush）的实时预览与合成可见性。
 *
 * 背景（用户报障原文）：
 *   > 目前 Brush 工具，鼠标绘制过程中画布会闪烁，导致 Brush 绘制出来的轨迹是断断续续的。
 *   > 目前测试的是 Eraser 有效果，其他模式下根本看不到绘制轨迹。
 *
 * 修复前的实测事实（阶段 1 原始数据，见交付报告）：
 *   1. 整个拖拽过程中画布**像素零变化**：React 的 `handlePointerDown` 在
 *      mask-brush 分支调用 `event.stopPropagation()`，React 19 在根容器以捕获阶段
 *      派发合成事件，该调用把原生 pointerdown 一起挡在 Leafer 的 view 之外，
 *      于是 `leafer:pointer.down` / `drag.start` / `drag` 计数恒为 0，Pen 预览从未执行。
 *   2. 一旦把 pointer 流放行（实验 A），原实现里每次 `moveTo/lineTo` 后的
 *      `leafer.forceRender()`（无 bounds = 整画布 block）造成一次拖拽 45 次整画布
 *      清屏、doc 树图层 460882/725088 像素变化（文档图像被 Leafer 原生 Dragger 拖动）。
 *   3. 提交后：erase 只让 tree 图层变化 maxDelta≈5（肉眼级不可见），paint/restore
 *      在目标 mask 上产生 0 像素变化。
 *
 * 本 spec 用**可证伪**的断言把这些修复钉住：
 *   - 背景层之外的三个 Leafer 图层里，拖拽期间必须出现局部清屏 + 笔画像素；
 *   - 拖拽期间**不得**出现整画布清屏（判据：clearRect 覆盖整个 canvas）；
 *   - 拖拽期间文档树图层像素必须零变化（画笔手势不得移动文档）；
 *   - 松手后天空层必须回到拖拽前状态（不留残影）；
 *   - 第一笔提交后第二笔仍能预览（tap 不得清空画笔的文档选择目标）；
 *   - erase 提交后画布必须出现**肉眼级**变化（maxDelta 阈值远高于修复前的 5）。
 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const MASK_THUMB = '[data-canvasforge-region="layers-panel"] img[alt="Mask preview"]'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'

/** Leafer App 的三个图层画布顺序：ground(0) / tree(1) / sky(2)。 */
const TREE_CANVAS = 1
const SKY_CANVAS = 2

/**
 * 拖拽预览的最小可见变化像素数。与既有断言**同一数值**（不是放宽阈值）：
 * 只把"某窗口内单次采样 > 4000"改成"超时前必然出现 > 4000 的增量重绘"。
 */
const PREVIEW_MIN_CHANGED = 4000

type MaskBrushMode = 'paint' | 'erase' | 'restore' | 'refine'

const MODES: readonly MaskBrushMode[] = ['paint', 'erase', 'restore', 'refine']

declare global {
  interface Window {
    __maskBrush: {
      fullClears: number
      partClears: number
      snapshots: Record<string, { width: number; height: number; data: Uint8ClampedArray }>
    }
    __maskBrushReset: () => void
    __maskBrushCounts: () => { fullClears: number; partClears: number }
    __maskBrushSnapshot: (key: string, canvasIndex: number) => boolean
    __maskBrushDiff: (key: string, canvasIndex: number) => { changed: number; total: number; maxDelta: number } | null
  }
}

/**
 * 页面内插桩（不进入产品代码）：
 *   - 包裹 2D context 的 `clearRect`：`w >= canvas.width && h >= canvas.height`
 *     视为“整画布清屏”。Leafer 的全舞台重绘走 `Leafer.forceRender()`（无 bounds）
 *     → `Renderer.addBlock(canvas.bounds)`；增量重绘走 `Renderer.clipRender()`
 *     → `Canvas.clearWorld(block)`，后者只清局部矩形，因此这条判据能区分二者。
 *   - 画布像素快照/差分，用于“预览是否真的画出来了”。
 */
async function installProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state = { fullClears: 0, partClears: 0, snapshots: {} as Record<string, { width: number; height: number; data: Uint8ClampedArray }> }
    window.__maskBrush = state

    const originalGetContext = HTMLCanvasElement.prototype.getContext as unknown as (
      this: HTMLCanvasElement,
      type: string,
      ...rest: unknown[]
    ) => CanvasRenderingContext2D | null
    const patchedGetContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]): CanvasRenderingContext2D | null {
      const context = originalGetContext.call(this, type, ...rest)
      if (type === '2d' && context && !(context as unknown as { __maskBrushProbed?: boolean }).__maskBrushProbed) {
        ;(context as unknown as { __maskBrushProbed?: boolean }).__maskBrushProbed = true
        const canvas = this
        const originalClearRect = context.clearRect.bind(context)
        context.clearRect = (x: number, y: number, w: number, h: number) => {
          if (w >= canvas.width && h >= canvas.height) state.fullClears += 1
          else state.partClears += 1
          originalClearRect(x, y, w, h)
        }
      }
      return context
    }
    ;(HTMLCanvasElement.prototype as unknown as { getContext: typeof patchedGetContext }).getContext = patchedGetContext

    window.__maskBrushReset = () => {
      state.fullClears = 0
      state.partClears = 0
      state.snapshots = {}
    }
    window.__maskBrushCounts = () => ({ fullClears: state.fullClears, partClears: state.partClears })
    window.__maskBrushSnapshot = (key, canvasIndex) => {
      const canvas = [...document.querySelectorAll<HTMLCanvasElement>('[data-canvasforge-region="canvas-viewport"] canvas')][canvasIndex]
      if (!canvas) return false
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) return false
      state.snapshots[key] = {
        width: canvas.width,
        height: canvas.height,
        data: Uint8ClampedArray.from(context.getImageData(0, 0, canvas.width, canvas.height).data),
      }
      return true
    }
    window.__maskBrushDiff = (key, canvasIndex) => {
      const before = state.snapshots[key]
      const canvas = [...document.querySelectorAll<HTMLCanvasElement>('[data-canvasforge-region="canvas-viewport"] canvas')][canvasIndex]
      if (!before || !canvas || canvas.width !== before.width || canvas.height !== before.height) return null
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) return null
      const now = context.getImageData(0, 0, canvas.width, canvas.height).data
      let changed = 0
      let maxDelta = 0
      for (let index = 0; index < now.length; index += 4) {
        const delta = Math.max(
          Math.abs(now[index]! - before.data[index]!),
          Math.abs(now[index + 1]! - before.data[index + 1]!),
          Math.abs(now[index + 2]! - before.data[index + 2]!),
          Math.abs(now[index + 3]! - before.data[index + 3]!),
        )
        if (delta > 0) {
          changed += 1
          if (delta > maxDelta) maxDelta = delta
        }
      }
      return { changed, total: canvas.width * canvas.height, maxDelta }
    }
  })
}

async function openMaskBrush(page: Page, mode: MaskBrushMode): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await page.addStyleTag({ content: '[data-canvasforge-server-upload-missing-token],[data-canvasforge-region="project-bar"]{display:none!important}' })
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')
  await openPanel(page, 'canvasforge.builtin.masks')
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Brush', exact: true }).click()
  await page.locator('[data-canvasforge-brush-target="mask"]').click()
  await page.locator(`[data-canvasforge-mask-brush-mode="${mode}"]`).click()
  // 等首帧文档与 mask 缩略图解码完成，避免拖拽期间插入一次由 image.loaded 触发的重绘。
  await page.waitForFunction((selector) => {
    const image = document.querySelector(selector) as HTMLImageElement | null
    return !!image && image.complete && image.naturalWidth > 0
  }, MASK_THUMB)
  await page.waitForTimeout(300)
}

/** 画笔起笔点：Mask 主语（头部圆）内部；按 `data-canvasforge-viewport` 换算成屏幕坐标。 */
async function strokeOrigin(page: Page, offsetX: number, offsetY: number): Promise<{ x: number; y: number; zoom: number }> {
  const viewport = page.locator(VIEWPORT)
  await viewport.scrollIntoViewIfNeeded()
  const bounds = await viewport.boundingBox()
  if (!bounds) throw new Error('Canvas viewport is not visible')
  const [zoom, panX, panY] = (await viewport.getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { x: bounds.x + panX + offsetX * zoom, y: bounds.y + panY + offsetY * zoom, zoom }
}

/** 按住并画 20 步，返回按住期间的数据（此时尚未松手）。 */
async function dragStroke(page: Page, start: { x: number; y: number }, stepX: number, stepY: number, steps = 20): Promise<void> {
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  for (let index = 1; index <= steps; index += 1) {
    await page.mouse.move(start.x + stepX * index, start.y + stepY * index)
  }
}

async function waitForBrushCommit(page: Page): Promise<void> {
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 30_000 })
}

test.beforeEach(async ({ page }) => {
  await installProbe(page)
})

for (const mode of MODES) {
  test(`draws a live incremental Pen preview in ${mode} mode without a full-stage repaint`, async ({ page }) => {
    await openMaskBrush(page, mode)
    const start = await strokeOrigin(page, 360, 260)

    await page.mouse.move(start.x, start.y)
    await page.evaluate(() => {
      window.__maskBrushReset()
      window.__maskBrushSnapshot('sky', 2)
      window.__maskBrushSnapshot('tree', 1)
    })
    await dragStroke(page, start, 6, 4)

    // TEST-ROBUST-01：渲染时序解耦 —— 轮询到"预览已合成到天空层"再取样；
    // 取样点仍是**按住期间**（松手前），断言语义不变。
    const during = await pollSettledCanvas(
      page,
      () => page.evaluate(() => ({
        counts: window.__maskBrushCounts(),
        sky: window.__maskBrushDiff('sky', 2)!,
        tree: window.__maskBrushDiff('tree', 1)!,
      })),
      {
        isSettled: (value) => value.sky !== null && value.sky.changed > PREVIEW_MIN_CHANGED,
        message: `${mode} 模式拖拽期间必须出现可见的 Pen 笔画（轮询到增量重绘出现为止）`,
      },
    )

    // 1) 预览必须真的落在天空层上：修复前这里恒为 0。
    expect(during.sky, '天空层必须能取到差分结果').not.toBeNull()
    expect(during.sky.changed, `${mode} 模式拖拽期间必须出现可见的 Pen 笔画`).toBeGreaterThan(PREVIEW_MIN_CHANGED)
    // 2) 必须是 Leafer 的增量渲染路径：发生局部清屏……
    expect(during.counts.partClears, '拖拽期间必须发生局部（clip）重绘').toBeGreaterThan(0)
    // 3) ……且**不得**出现整画布清屏（整舞台 forceRender 的指纹）。
    expect(during.counts.fullClears, '拖拽期间不得整画布清屏').toBe(0)
    // 4) 文档树图层必须零变化：画笔手势不得移动文档。
    expect(during.tree.changed, '画笔手势期间文档树图层不得变化').toBe(0)

    await page.mouse.up()
    await waitForBrushCommit(page)

    // 5) 松手后 Pen 必须被清干净（clearPath 生效，无残影）。
    const afterRelease = await page.evaluate(() => window.__maskBrushDiff('sky', 2)!)
    expect(afterRelease.changed, '松手后天空层必须回到拖拽前状态').toBe(0)
  })
}

test('keeps the mask brush target alive across consecutive strokes', async ({ page }) => {
  await openMaskBrush(page, 'erase')
  const start = await strokeOrigin(page, 360, 260)

  await dragStroke(page, start, 6, 4)
  await page.mouse.up()
  await waitForBrushCommit(page)

  await page.evaluate(() => {
    window.__maskBrushReset()
    window.__maskBrushSnapshot('clean', 2)
  })
  await dragStroke(page, start, 6, 4)
  // TEST-ROBUST-01：轮询到第二笔的预览真的合成到天空层（渲染停顿下不再采到 0）。
  const during = await pollSettledCanvas(
    page,
    () => page.evaluate(() => window.__maskBrushDiff('clean', 2)!),
    {
      isSettled: (diff) => diff !== null && diff.changed > PREVIEW_MIN_CHANGED,
      message: '第二笔必须仍有可见预览（选择目标未被 tap 清空；轮询到增量重绘出现为止）',
    },
  )
  // 第二笔仍然有预览，说明 Leafer 的 tap 没有把画笔的文档选择目标清空。
  expect(during.changed, '第二笔必须仍有可见预览（选择目标未被 tap 清空）').toBeGreaterThan(PREVIEW_MIN_CHANGED)
  await page.mouse.up()
})

test('composites an erased mask into the canvas at a visible magnitude', async ({ page }) => {
  await openMaskBrush(page, 'erase')
  const start = await strokeOrigin(page, 360, 260)

  await page.evaluate(() => { window.__maskBrushSnapshot('tree', 1) })
  await dragStroke(page, start, 6, 4)
  await page.mouse.up()
  await waitForBrushCommit(page)

  // 修复前 erase 的 tree 图层 maxDelta≈5（肉眼级不可见），修复后实测 ≈166。
  // TEST-ROBUST-01：不变量同时要求"肉眼级 maxDelta"与"可见变化像素数"，两帧 flush 后轮询，
  // 避免"maxDelta 先达标、可见像素还没合成完"时提前取样（两个阈值都与既有断言一致）。
  const tree = await pollSettledCanvas(
    page,
    () => page.evaluate(() => window.__maskBrushDiff('tree', 1)!),
    {
      isSettled: (diff) => diff !== null && diff.maxDelta > 40 && diff.changed > PREVIEW_MIN_CHANGED,
      message: 'erase 提交后画布必须出现肉眼级变化（合成必须计入 mask 的 alpha 通道）',
    },
  )
  expect(tree.maxDelta).toBeGreaterThan(40)
  expect(tree.changed).toBeGreaterThan(PREVIEW_MIN_CHANGED)
})
