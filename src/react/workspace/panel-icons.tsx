/**
 * 右侧停靠区的面板图标（内联 SVG）。
 *
 * ## 为什么内联而不是引入图标库
 *
 * `react-icons` 这类包以**整包**发布：本项目曾为 4 个图标付出 85MB 安装体积。
 * 面板图标总共不到 10 个，直接内联 path 更划算。
 *
 * ## 约定
 *
 * 统一 `viewBox="0 0 24 24"` + `stroke="currentColor"`，因此图标跟随主题变量
 * （`--canvasforge-text` / `--canvasforge-muted`）自动变色，不需要单独的深/浅色资源。
 *
 * 图形取自 Lucide（ISC 许可），只复制 path 数据，不引入依赖。
 */
import type { ReactNode } from 'react'

function Glyph({ children }: { readonly children: ReactNode }): React.ReactNode {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  )
}

/** 图层：堆叠。 */
function LayersGlyph(): React.ReactNode {
  return (
    <Glyph>
      <path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z" />
      <path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65" />
      <path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65" />
    </Glyph>
  )
}

/** 属性：调节滑块。 */
function SlidersGlyph(): React.ReactNode {
  return (
    <Glyph>
      <line x1="4" x2="4" y1="21" y2="14" />
      <line x1="4" x2="4" y1="10" y2="3" />
      <line x1="12" x2="12" y1="21" y2="12" />
      <line x1="12" x2="12" y1="8" y2="3" />
      <line x1="20" x2="20" y1="21" y2="16" />
      <line x1="20" x2="20" y1="12" y2="3" />
      <line x1="2" x2="6" y1="14" y2="14" />
      <line x1="10" x2="14" y1="8" y2="8" />
      <line x1="18" x2="22" y1="16" y2="16" />
    </Glyph>
  )
}

/** 调整：亮度/对比。 */
function SunGlyph(): React.ReactNode {
  return (
    <Glyph>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.93 4.93 1.41 1.41" />
      <path d="m17.66 17.66 1.41 1.41" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m6.34 17.66-1.41 1.41" />
      <path d="m19.07 4.93-1.41 1.41" />
    </Glyph>
  )
}

/** 蒙版：遮罩。 */
function MaskGlyph(): React.ReactNode {
  return (
    <Glyph>
      <rect width="18" height="18" x="3" y="3" rx="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
    </Glyph>
  )
}

/** 通道：分层色环。 */
function ChannelsGlyph(): React.ReactNode {
  return (
    <Glyph>
      <path d="M12 2v20" />
      <path d="M2 12h20" />
      <circle cx="12" cy="12" r="10" />
    </Glyph>
  )
}

/** 元数据：文档信息。 */
function FileInfoGlyph(): React.ReactNode {
  return (
    <Glyph>
      <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="16" x2="8" y1="13" y2="13" />
      <line x1="16" x2="8" y1="17" y2="17" />
    </Glyph>
  )
}

/** 历史：带箭头的时钟。 */
function HistoryGlyph(): React.ReactNode {
  return (
    <Glyph>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
      <polyline points="12 7 12 12 15 14" />
    </Glyph>
  )
}

/** 动画：播放。 */
function PlayGlyph(): React.ReactNode {
  return (
    <Glyph>
      <polygon points="6 3 20 12 6 21 6 3" />
    </Glyph>
  )
}

/** 兜底：未知面板用方块，避免布局跳动。 */
function FallbackGlyph(): React.ReactNode {
  return (
    <Glyph>
      <rect width="18" height="18" x="3" y="3" rx="2" />
    </Glyph>
  )
}

/**
 * 面板 id → 图标。
 *
 * 用**插件 id** 而不是标题匹配：标题会被 i18n 翻译（中/英），
 * 按标题找图标会在切换语言后失效。
 */
const PANEL_GLYPHS: Readonly<Record<string, () => React.ReactNode>> = {
  'canvasforge.builtin.layers': LayersGlyph,
  'canvasforge.builtin.properties': SlidersGlyph,
  'canvasforge.builtin.adjustments': SunGlyph,
  'canvasforge.builtin.masks': MaskGlyph,
  'canvasforge.builtin.channels': ChannelsGlyph,
  'canvasforge.builtin.image-metadata': FileInfoGlyph,
  'canvasforge.builtin.apng': PlayGlyph,
  'canvasforge.builtin.history': HistoryGlyph,
}

/** 取某面板的图标组件；未注册时回退到方块。 */
export function panelGlyph(panelId: string): React.ReactNode {
  const Glyph = PANEL_GLYPHS[panelId] ?? FallbackGlyph
  return <Glyph />
}