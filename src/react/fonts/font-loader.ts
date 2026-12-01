/**
 * 字体加载：按需注入 Web Font 样式表。
 *
 * 与宿主应用旧版 layout 的做法保持一致（fonts.font.im 是 Google Fonts 的国内镜像，
 * 直连 fonts.googleapis.com 在部分网络下不可用），但改成**按需注入**而不是写死在 layout：
 * 编辑器组件可能被嵌进任意宿主页面，不应该假设宿主已经加载了字体。
 *
 * 三条约束：
 * 1. **幂等**：同一个 provider 只注入一次，重复挂载不会产生重复 `<link>`。
 * 2. **SSR 安全**：没有 `document` 时直接返回，不抛异常。
 * 3. **可替换**：自托管字体时用 `provider: 'none'` 自行管理，或传自定义 URL。
 */

import { CJK_FONTS, LATIN_FONTS, fontFiles, listFontsForUi } from './font-catalog.js'

export type FontProvider = 'font-im' | 'none'

export interface FontLoaderOptions {
  /** 默认 `font-im`（Google Fonts 国内镜像）。 */
  readonly provider?: FontProvider
  /** 自定义样式表 URL；给出时优先于 provider。 */
  readonly stylesheetUrl?: string
  /** 样式表注入的目标，默认 `document.head`。 */
  readonly container?: HTMLElement
}

/** 旧版 layout 里用的中文清单（css2 接口，支持可变字重）。 */
export const FONT_IM_CJK_URL =
  'https://fonts.font.im/css2?family=Ma+Shan+Zheng&family=Noto+Sans+SC:wght@100..900&family=Noto+Serif+SC:wght@200..900&family=ZCOOL+KuaiLe&family=ZCOOL+XiaoWei&family=Zhi+Mang+Xing&display=swap'

/** 旧版 layout 里用的拉丁清单。 */
export const FONT_IM_LATIN_URL =
  'https://fonts.font.im/css?family=Open+Sans:400,300,300italic,400italic,600,600italic,700,700italic|Roboto:400,300,300italic,400italic,500,500italic,700,700italic|Lato:400,300italic,300,400italic,700|Oswald:400,300,700|Lora:400,400italic,700,700italic|Montserrat:400,700|Ubuntu:400,300,300italic,400italic,500,500italic,700,700italic|Droid+Serif:400,400italic,700,700italic|Indie+Flower|Poiret+One|Dosis:400,300,500,600,700|Lobster|Hind:400,300,500,600|Pacifico&display=swap'

const INJECTED = new Set<string>()

/**
 * 自托管字体的基路径。
 *
 * 宿主必须设置它：字体产物跟 wasm 一样进 .next/static/，URL 会带 CDN 前缀，
 * 硬编码 /fonts 在生产环境会 404——而 404 的表现是字体没加载上、悄悄回退。
 */
let fontBasePath = '/fonts'

export function setFontBasePath(basePath: string): void {
  fontBasePath = basePath.replace(/\/+$/, '')
}

export function getFontBasePath(): string {
  return fontBasePath
}

function inject(href: string, container: HTMLElement): void {
  if (INJECTED.has(href)) return
  // 不用 CSS.escape：jsdom 与老浏览器里它可能缺失，而 URL 含 / : ? & 时选择器会炸。
  // 直接遍历比较属性值，代价是 link 数量级（个位数），可忽略。
  const existing = Array.from(container.querySelectorAll('link[data-canvasforge-font]'))
  if (existing.some((element) => element.getAttribute('data-canvasforge-font') === href)) {
    INJECTED.add(href)
    return
  }
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = href
  link.dataset.canvasforgeFont = href
  // 字体加载失败不应阻塞编辑器：静默降级到系统字体。
  container.appendChild(link)
  INJECTED.add(href)
}

/**
 * 注入字体样式表。返回被注入（或已存在）的 URL 列表。
 *
 * 幂等：同一 URL 只注入一次；已注入过的调用直接返回。
 */
export function loadFonts(options: FontLoaderOptions = {}): readonly string[] {
  if (typeof document === 'undefined') return []
  const provider = options.provider ?? 'font-im'
  if (provider === 'none' && !options.stylesheetUrl) return []

  const container = options.container ?? document.head
  const urls = options.stylesheetUrl
    ? [options.stylesheetUrl]
    : [FONT_IM_CJK_URL, FONT_IM_LATIN_URL]

  for (const url of urls) inject(url, container)
  return urls
}

/**
 * 用 FontFace 加载**自托管**字体文件。
 *
 * 这是客户端与 Rust 导出字形一致的唯一途径：两边吃的必须是同一批 ttf 字节。
 * 文件缺失时静默跳过（返回未加载的 family 列表），由调用方决定是否回退 CDN。
 *
 * @param basePath 字体文件目录，默认 /fonts（部署时把 assets/fonts 拷到站点的 /fonts）
 */
export async function loadLocalFonts(basePath = fontBasePath): Promise<readonly string[]> {
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') return []

  const failed: string[] = []
  const families = listFontsForUi().filter((font) => font.loadable)

  for (const font of families) {
    for (const weightIndex of font.weights.keys()) {
      const weight = font.weights[weightIndex] as number
      const file = fontFiles(font)[weightIndex] as string
      const face = new FontFace(font.family, 'url(' + basePath + '/' + file + ')', {
        weight: String(weight),
        style: 'normal',
      })
      try {
        const loaded = await face.load()
        document.fonts.add(loaded)
      } catch {
        failed.push(font.family + '@' + weight)
      }
    }
  }

  return failed
}

/** 仅供测试：重置注入记录。 */
export function resetFontLoaderForTests(): void {
  INJECTED.clear()
}

/** 字体是否已在当前文档中被加载过（用于面板提示）。 */
export function areFontsInjected(): boolean {
  return INJECTED.size > 0
}

/** 目录里可加载的字体数量，供读屏与文档使用。 */
export const LOADABLE_FONT_COUNT = CJK_FONTS.filter((font) => font.loadable).length
  + LATIN_FONTS.filter((font) => font.loadable).length
