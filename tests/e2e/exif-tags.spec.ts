import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** E5-METADATA-03：标准 Exif tag 名称/格式化 + 指针隐藏 + 未知标签折叠。 */

const PANEL = '[data-canvasforge-region="png-metadata"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const PROPERTIES = '[data-canvasforge-region="properties-panel"]'

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
  await page.getByLabel('Scenario').selectOption('exif-metadata')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.image-metadata')
  await expect(page.locator(PANEL)).toHaveAttribute('data-png-metadata-state', 'ready', { timeout: 20_000 })
}

function field(page: Page, tag: string): ReturnType<Page['locator']> {
  return page.locator(`${PANEL} [data-exif-tag="${tag}"] code`)
}

test('standard Exif tags show canonical names and formatted values', async ({ page }) => {
  await open(page)
  expect(await field(page, '0x9000').innerText()).toBe('0231')
  expect(await field(page, '0x9101').innerText()).toBe('Y Cb Cr -')
  expect(await field(page, '0xA401').innerText()).toBe('Normal')
  expect(await field(page, '0xA403').innerText()).toBe('Manual')
  expect(await field(page, '0xA405').innerText()).toBe('37 mm')
  expect(await field(page, '0x9290').innerText()).toBe('123')
  expect(await field(page, '0xA300').innerText()).toBe('DSC')
  expect(await field(page, '0xA301').innerText()).toBe('Directly captured')
  expect(await field(page, '0x927C').innerText()).toContain('MakerNote')
  expect(await field(page, '0x9286').innerText()).toContain('ASCII')
  // 既有 IFD0 字段仍正常
  expect(await field(page, '0x010F').innerText()).toBe('CanvasForge')
  expect(await field(page, '0x0110').innerText()).toBe('CanvasForgeCam X1')
})

test('only structure pointers actually traversed are hidden (IFD-scoped)', async ({ page }) => {
  await open(page)
  // Codex P2：0x8769/0x8825 仅在 IFD0 是结构指针（解析器确实读取 Exif/GPS IFD）；
  // 0xA005 不隐藏——本解析器尚未读取 Interop IFD，保留为可见字段。
  for (const pointer of ['0x8769', '0x8825']) {
    await expect(page.locator(`${PANEL} [data-exif-tag="${pointer}"]`)).toHaveCount(0)
  }
  await expect(page.locator(PANEL)).not.toContainText('UnknownTag 0x8769')
  await expect(page.locator(PANEL)).not.toContainText('UnknownTag 0x8825')
})

test('truly unknown tags are collapsed by default and expandable', async ({ page }) => {
  await open(page)
  const details = page.locator(`${PANEL} details[data-canvasforge-exif-unknown]`)
  await expect(details).toBeVisible()
  await expect(details).not.toHaveAttribute('open', /.*/)
  const row = details.locator('[data-exif-unknown-tag="0xC7A1"]')
  await expect(row).toBeHidden()
  await details.locator('summary').click()
  await expect(details).toHaveAttribute('open', /.*/)
  await expect(row).toBeVisible()
  await expect(row).toContainText('Tag 0xC7A1')
  await expect(row).toContainText('custom')
  // 未知标签不在常规字段区平铺。
  await expect(page.locator(`${PANEL} [data-exif-tag="0xC7A1"]`)).toHaveCount(0)
})
