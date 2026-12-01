/**
 * 字体目录：文本图层可选字体清单。
 *
 * 来源：宿主应用旧版 layout 里注释掉的 fonts.font.im 引用（Google Fonts 国内镜像）。
 * 把那份 CSS 清单结构化成数据，避免「字体名靠用户手打」。
 *
 * 两点约定：
 * 1. **CSS family 名就是这里的 key**：写入 TextLayer.fontFamily 的字符串必须能被
 *    Canvas 与 Leafer 直接使用，不做二次映射。
 * 2. **区分 CJK 与拉丁**：中文字体的回退链与字重行为完全不同，混在一起会让用户选到
 *    「看起来没生效」的字体。每一项都标了 scripts。
 */

/**
 * 字体文件名：与 scripts/fetch-fonts.mjs 产出的 manifest 一一对应。
 *
 * 命名规则必须与拉取脚本一致，否则客户端会加载到不存在的文件而静默回退 CDN——
 * 那就等于没有统一字体。
 */
export function fontFileName(family: string, weight: number): string {
  return family.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + weight + '.ttf'
}

export type FontScript = 'cjk' | 'latin'

export interface FontDefinition {
  /** CSS font-family 值，直接写入 TextLayer.fontFamily。 */
  readonly family: string
  /** 中文名（便于面板展示）。 */
  readonly labelZh: string
  /** 英文名。 */
  readonly labelEn: string
  readonly scripts: readonly FontScript[]
  /** 可选字重；可变字体写 min-max 也只用离散值表示可用档位。 */
  readonly weights: readonly number[]
  /** 是否已配置加载源；false 表示只能依赖系统已装字体。 */
  readonly loadable: boolean
}

/** 中文字体：来自 fonts.font.im 的 css2 接口。 */
export const CJK_FONTS: readonly FontDefinition[] = [
  { family: 'Noto Sans SC', labelZh: '思源黑体', labelEn: 'Noto Sans SC', scripts: ['cjk', 'latin'], weights: [400], loadable: true },
  { family: 'Noto Serif SC', labelZh: '思源宋体', labelEn: 'Noto Serif SC', scripts: ['cjk', 'latin'], weights: [400], loadable: true },
  { family: 'Ma Shan Zheng', labelZh: '马善政楷书', labelEn: 'Ma Shan Zheng', scripts: ['cjk'], weights: [400], loadable: true },
  { family: 'ZCOOL KuaiLe', labelZh: '站酷快乐体', labelEn: 'ZCOOL KuaiLe', scripts: ['cjk'], weights: [400], loadable: true },
  { family: 'ZCOOL XiaoWei', labelZh: '站酷小薇体', labelEn: 'ZCOOL XiaoWei', scripts: ['cjk'], weights: [400], loadable: true },
  { family: 'Zhi Mang Xing', labelZh: '志莽行书', labelEn: 'Zhi Mang Xing', scripts: ['cjk'], weights: [400], loadable: true },
]

/** 拉丁字体：来自 fonts.font.im 的旧 css 接口。 */
export const LATIN_FONTS: readonly FontDefinition[] = [
  { family: 'Open Sans', labelZh: 'Open Sans', labelEn: 'Open Sans', scripts: ['latin'], weights: [400, 700], loadable: true },
  { family: 'Roboto', labelZh: 'Roboto', labelEn: 'Roboto', scripts: ['latin'], weights: [400, 700], loadable: true },
  { family: 'Lato', labelZh: 'Lato', labelEn: 'Lato', scripts: ['latin'], weights: [400, 700], loadable: true },
  { family: 'Oswald', labelZh: 'Oswald', labelEn: 'Oswald', scripts: ['latin'], weights: [400, 700], loadable: true },
  { family: 'Lora', labelZh: 'Lora', labelEn: 'Lora', scripts: ['latin'], weights: [400, 700], loadable: true },
  { family: 'Montserrat', labelZh: 'Montserrat', labelEn: 'Montserrat', scripts: ['latin'], weights: [400, 700], loadable: true },
  { family: 'Ubuntu', labelZh: 'Ubuntu', labelEn: 'Ubuntu', scripts: ['latin'], weights: [400, 700], loadable: true },
  { family: 'Droid Serif', labelZh: 'Droid Serif', labelEn: 'Droid Serif', scripts: ['latin'], weights: [400, 700], loadable: true },
  { family: 'Indie Flower', labelZh: 'Indie Flower', labelEn: 'Indie Flower', scripts: ['latin'], weights: [400], loadable: true },
  { family: 'Poiret One', labelZh: 'Poiret One', labelEn: 'Poiret One', scripts: ['latin'], weights: [400], loadable: true },
  { family: 'Dosis', labelZh: 'Dosis', labelEn: 'Dosis', scripts: ['latin'], weights: [400, 700], loadable: true },
  { family: 'Lobster', labelZh: 'Lobster', labelEn: 'Lobster', scripts: ['latin'], weights: [400], loadable: true },
  { family: 'Hind', labelZh: 'Hind', labelEn: 'Hind', scripts: ['latin'], weights: [400, 700], loadable: true },
  { family: 'Pacifico', labelZh: 'Pacifico', labelEn: 'Pacifico', scripts: ['latin'], weights: [400], loadable: true },
]

/** 始终可用的系统字体（不依赖网络）。 */
export const SYSTEM_FONTS: readonly FontDefinition[] = [
  { family: 'sans-serif', labelZh: '系统无衬线', labelEn: 'System Sans', scripts: ['cjk', 'latin'], weights: [400, 700], loadable: false },
  { family: 'serif', labelZh: '系统衬线', labelEn: 'System Serif', scripts: ['cjk', 'latin'], weights: [400, 700], loadable: false },
  { family: 'monospace', labelZh: '系统等宽', labelEn: 'System Mono', scripts: ['latin'], weights: [400, 700], loadable: false },
]

export const ALL_FONTS: readonly FontDefinition[] = [...SYSTEM_FONTS, ...CJK_FONTS, ...LATIN_FONTS]

const BY_FAMILY: ReadonlyMap<string, FontDefinition> = new Map(ALL_FONTS.map((font) => [font.family, font]))

/** 按 family 查字体定义；未收录返回 undefined。 */
export function findFont(family: string): FontDefinition | undefined {
  return BY_FAMILY.get(family)
}

/** 面板展示用：先系统字体，再中文，再拉丁。 */
export function listFontsForUi(): readonly FontDefinition[] {
  return ALL_FONTS
}

/** 某个字体族需要加载的全部文件（每个字重一个 ttf）。 */
export function fontFiles(font: FontDefinition): readonly string[] {
  if (!font.loadable) return []
  return font.weights.map((weight) => fontFileName(font.family, weight))
}
