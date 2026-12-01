import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

// i18n（I18N-01c）：本文件的界面断言按 **en-US** 语言包取值（既有定位器使用英文标签/名称），
// 所以用 `test.use({ locale })` 把 fixture 的 `navigator.language` 固定为 en-US —— locale 走真实
// 浏览器协商链，不依赖运行机器的语言；默认 locale（zh-CN）由新增的 zh-cn 用例覆盖。
test.use({ locale: 'en-US' })

/**
 * MASK-03：Channels → 独立 Mask + 掩码集合运算（替换/相交/并集/相减）。
 *
 * 语义与 PROC-03 的通道决策一致：规范遮罩 = **不透明灰度**、亮度承载覆盖度，
 * 覆盖度一律由 `detect_mask_channel` 判定，输出恒为不透明灰度 PNG。
 *
 * 逐条可证伪：
 *  - 多选通道若仍走旧的 canvas 合成（选中 alpha 时保留透明度），"全不透明"与
 *    "亮度 = 所选通道平均"两条断言都会失败；
 *  - 若 `mask-combine` 的四种运算被改成别的定义（例如 intersect 取大），
 *    组合用例里逐点的期望值会失败；
 *  - 若遮罩挂载不是一笔事务，一次 Undo 不会让遮罩消失。
 */

const MASKS_PANEL = '[data-canvasforge-region="masks-panel"]'
const CHANNELS_PANEL = '[data-canvasforge-region="channels-panel"]'
const MASK_THUMB = '[data-canvasforge-region="layers-panel"] img[alt="Mask preview"]'
const LAYER_THUMB = '[data-canvasforge-region="layers-panel"] .canvasforge-layer-thumbnail-image'
const PREVIEW_IMG = `${CHANNELS_PANEL} .canvasforge-channel-tab-panel img`

/** 取样点（fixture 图像为 960×640）。 */
const SAMPLES = [[100, 100], [440, 360], [700, 500]] as const

interface ImageRead {
  readonly size: string
  readonly nonOpaque: number
  readonly nonGray: number
  readonly samples: Record<string, number[]>
}

/**
 * 读一张页面内的 <img>：**取样必须走分离的 Image**（XB-01 结论）——WebKit 对仍在 DOM 里的
 * <img> 会按元素 CSS 盒解析 SVG 百分比几何，直接 drawImage 会得到空白快照。
 */
async function readImage(page: Page, selector: string): Promise<ImageRead> {
  return page.evaluate(async ({ selector: target, points }) => {
    const element = document.querySelector(target) as HTMLImageElement | null
    if (!element) throw new Error(`Missing image: ${target}`)
    const image = new Image()
    image.src = element.src
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    context.drawImage(image, 0, 0)
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data
    let nonOpaque = 0
    let nonGray = 0
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3] !== 255) nonOpaque += 1
      if (!(data[index] === data[index + 1] && data[index + 1] === data[index + 2])) nonGray += 1
    }
    const samples: Record<string, number[]> = {}
    for (const [x, y] of points as Array<[number, number]>) {
      const index = (y * canvas.width + x) * 4
      samples[`${x},${y}`] = [data[index]!, data[index + 1]!, data[index + 2]!, data[index + 3]!]
    }
    return { size: `${canvas.width}x${canvas.height}`, nonOpaque, nonGray, samples }
  }, { selector, points: SAMPLES as unknown as number[][] })
}

async function openChannels(page: Page, panel: 'masks' | 'channels'): Promise<void> {
  await openPanel(page, 'canvasforge.builtin.layers')
  const row = page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item').first()
  if (await row.count() > 0) await row.click()
  await openPanel(page, panel === 'masks' ? 'canvasforge.builtin.masks' : 'canvasforge.builtin.channels')
}

async function openLab(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')
}

/**
 * 只选中给定通道并等预览稳定，然后返回预览在取样点上的覆盖度。
 *
 * 关键：期望值一律来自**同一个 Rust 路径**的另一份结果（例如单通道预览），
 * 而不是浏览器对 SVG 的栅格化——SVG 梯度在不同引擎会差 1–2 级（XB-01 已记录），
 * 那样逐点精确断言就只能靠容差。
 */
async function readChannelPreview(page: Page, channels: readonly string[]): Promise<Map<string, number>> {
  await selectChannels(page, channels)
  const preview = await readImage(page, PREVIEW_IMG)
  const values = new Map<string, number>()
  for (const sample of SAMPLES) {
    const pixel = preview.samples[`${sample[0]},${sample[1]}`]!
    expect(pixel[3], `preview must stay opaque at ${sample.join(',')}`).toBe(255)
    expect(pixel[0], `preview must stay grayscale at ${sample.join(',')}`).toBe(pixel[1])
    values.set(`${sample[0]},${sample[1]}`, pixel[0]!)
  }
  return values
}

async function selectChannels(page: Page, channels: readonly string[]): Promise<void> {

  // 通道按钮是 toggle：先把当前选中的全部点掉，再选中目标集合，最后只等一次预览。
  for (const channel of ['Red', 'Green', 'Blue', 'Alpha']) {
    const button = page.getByRole('radio', { name: channel, exact: true })
    if (await button.getAttribute('aria-checked') === 'true') await button.click()
  }
  for (const channel of channels) {
    await page.getByRole('radio', { name: channel, exact: true }).click()
  }
  // 确定性信号：预览区域的无障碍名会跟着选择变化（`<code> channel preview`），
  // 只等 <img> 解码会命中"上一份预览仍然 loaded"的竞态。
  const expectedLabel = `${channels.join(' + ')} channel preview`
  await expect(page.locator(`${CHANNELS_PANEL} .canvasforge-channel-tab-panel`))
    .toHaveAttribute('aria-label', expectedLabel, { timeout: 30_000 })
  // 预览走 `URL.createObjectURL`（blob:），再确认它真的被解码出内容。
  await page.waitForFunction((selector) => {
    const image = document.querySelector(selector) as HTMLImageElement | null
    return !!image && image.complete && image.naturalWidth > 0
  }, PREVIEW_IMG, { timeout: 30_000 })
  await page.waitForTimeout(300)
}

test('averages the selected channels into an opaque grayscale preview', async ({ page }) => {
  await openLab(page)
  await openChannels(page, 'channels')

  // 期望值来自同一 Rust 路径：R 单通道预览 = 源图 R，A 单通道预览 = 源图 A。
  const red = await readChannelPreview(page, ['Red'])
  const alpha = await readChannelPreview(page, ['Alpha'])
  const both = await readChannelPreview(page, ['Red', 'Alpha'])

  for (const sample of SAMPLES) {
    const key = `${sample[0]},${sample[1]}`
    expect(both.get(key), `R+A coverage at ${key}`).toBe(Math.round((red.get(key)! + alpha.get(key)!) / 2))
  }
  await expect(page.locator('[role="alert"]')).toHaveCount(0)
})

test('materializes the selected channels as an independent layer mask in one transaction', async ({ page }) => {
  await openLab(page)
  await openChannels(page, 'masks')
  // 先移除 fixture 遮罩，露出"没有遮罩"的图层，才能把通道结果挂成遮罩。
  await page.locator(MASKS_PANEL).getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(page.locator(MASK_THUMB)).toHaveCount(0)

  await openChannels(page, 'channels')
  const green = await readChannelPreview(page, ['Green'])
  const alpha = await readChannelPreview(page, ['Alpha'])
  await selectChannels(page, ['Green', 'Alpha'])
  const preview = await readImage(page, PREVIEW_IMG)
  await page.locator('[data-testid="channel-to-mask"]').click()

  await openChannels(page, 'masks')
  await expect(page.locator(MASKS_PANEL)).toHaveAttribute('data-mask-asset-mime', 'image/png', { timeout: 30_000 })
  await expect(page.locator(MASK_THUMB)).toHaveCount(1)
  const mask = await readImage(page, MASK_THUMB)
  expect(mask.size).toBe(preview.size)
  expect(mask.nonOpaque, '通道生成的遮罩必须是规范不透明灰度').toBe(0)
  expect(mask.nonGray).toBe(0)
  for (const sample of SAMPLES) {
    const key = `${sample[0]},${sample[1]}`
    // 遮罩必须与预览逐点一致（同一次处理器结果落盘），且覆盖度 = G 与 A 的平均。
    expect(mask.samples[key], `mask matches preview at ${key}`).toEqual(preview.samples[key])
    expect(mask.samples[key]![0], `G+A coverage at ${key}`).toBe(Math.round((green.get(key)! + alpha.get(key)!) / 2))
  }
  await expect(page.locator('[role="alert"]')).toHaveCount(0)

  // 一笔事务：一次 Undo 让遮罩消失，一次 Redo 让它回来。
  const workspace = page.locator('.canvasforge-editor-workspace').first()
  await workspace.getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator(MASK_THUMB)).toHaveCount(0)
  await workspace.getByRole('button', { name: 'Redo' }).click()
  await expect(page.locator(MASK_THUMB)).toHaveCount(1)
})

test('combines the channel mask with the existing mask through replace, union, intersect and subtract', async ({ page }) => {
  await openLab(page)
  await openChannels(page, 'masks')
  // 确定性基准：纯白遮罩（覆盖度 255），四种运算都能用逐点数学验证。
  await page.locator(MASKS_PANEL).getByRole('button', { name: 'Remove', exact: true }).click()
  await page.getByRole('button', { name: 'Add mask', exact: true }).click()
  await expect(page.locator(MASK_THUMB)).toHaveCount(1)

  await openChannels(page, 'channels')
  const channelValue = {
    Red: await readChannelPreview(page, ['Red']),
    Green: await readChannelPreview(page, ['Green']),
    Blue: await readChannelPreview(page, ['Blue']),
  }
  const steps = [
    { ui: 'Red', operation: 'replace' as const },
    { ui: 'Green', operation: 'union' as const },
    { ui: 'Blue', operation: 'intersect' as const },
    { ui: 'Blue', operation: 'subtract' as const },
  ] as const

  let expected = new Map<string, number>(SAMPLES.map((sample) => [`${sample[0]},${sample[1]}`, 255]))
  for (const step of steps) {
    await selectChannels(page, [step.ui])
    await page.locator('[data-testid="channel-combine-operation"]').selectOption(step.operation)
    // 确定性前置条件：**这一次**合成所用的预览必须已经是本步通道的结果。
    // 只等按钮可用会命中"上一次选择的预览仍然 isCurrentPreview"的竞态，
    // 于是 union 会拿旧通道当 other（实测过一次：max(49,49)=49）。
    const firstKey = `${SAMPLES[0][0]},${SAMPLES[0][1]}`
    const expectedPreview = channelValue[step.ui].get(firstKey)!
    await expect.poll(
      async () => (await readImage(page, PREVIEW_IMG)).samples[firstKey]![0],
      { timeout: 30_000, message: `${step.ui} channel preview must be current` },
    ).toBe(expectedPreview)
    await page.waitForFunction(() => {
      const button = document.querySelector('[data-testid="channel-combine-mask"]') as HTMLButtonElement | null
      return !!button && !button.disabled
    }, undefined, { timeout: 30_000 })
    const beforeSrc = await page.locator(MASK_THUMB).evaluate((image) => (image as HTMLImageElement).src)
    await page.locator('[data-testid="channel-combine-mask"]').click()

    await openChannels(page, 'masks')
    await expect(page.locator(MASKS_PANEL)).toHaveAttribute('data-mask-asset-mime', 'image/png', { timeout: 30_000 })
    // 内容级后置条件：遮罩资产必须真的被这一次合成改写（mime 早已是 image/png，等不出来）。
    await expect(page.locator(MASK_THUMB)).not.toHaveAttribute('src', beforeSrc, { timeout: 30_000 })
    const mask = await readImage(page, MASK_THUMB)
    const next = new Map<string, number>()
    for (const sample of SAMPLES) {
      const key = `${sample[0]},${sample[1]}`
      const base = expected.get(key)!
      const other = channelValue[step.ui].get(key)!
      const value = step.operation === 'replace'
        ? other
        : step.operation === 'union'
          ? Math.max(base, other)
          : step.operation === 'intersect'
            ? Math.min(base, other)
            : Math.round(base * (1 - other / 255))
      expect(mask.samples[key], `${step.operation} at ${key} (base ${base}, other ${other})`)
        .toEqual([value, value, value, 255])
      next.set(key, value)
    }
    expect(mask.nonOpaque).toBe(0)
    expected = next
    await openChannels(page, 'channels')
  }

  await expect(page.locator('[role="alert"]')).toHaveCount(0)
})
