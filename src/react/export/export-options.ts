import type { ExportDocumentBackground, ExportDocumentErrorKind, ExportFormat } from './export-document.js'

/**
 * 导出面板的选项模型。
 *
 * 这里是"面板怎么表达导出"的唯一事实源：格式、压缩档位、背景、文件名模板。
 * 宿主只需要渲染控件并把结果交给 `exportDocument`，不要各自再维护一份语义
 * （否则 PNG 档位是否有效、扩展名怎么来这类规则会在多处漂移）。
 */

/** 压缩档位。只有 JPEG 是有损的，其余格式忽略此设置。 */
export type ExportQuality = 'original' | 'high' | 'medium' | 'small'

/** 背景处理方式（面板取值，与 `ExportDocumentBackground` 的 kind 一一对应）。 */
export type ExportBackgroundChoice = 'document' | 'transparent' | 'custom-color'

export interface ExportOptions {
  readonly background: ExportBackgroundChoice
  /** `custom-color` 时生效，形如 `#ffffff`。 */
  readonly customColor?: string
  /**
   * 文件名模板，支持 `[filename]` / `[datetime]` / `[date]` 占位符。
   */
  readonly fileNameTemplate: string
  readonly format: ExportFormat
  readonly quality: ExportQuality
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  background: 'document',
  customColor: '#ffffff',
  fileNameTemplate: 'canvasforge-[filename]-[datetime]',
  format: 'image/png',
  quality: 'original',
}

/** 文件名模板里可用的占位符，供面板展示说明。 */
export const FILE_NAME_TOKENS = ['[filename]', '[datetime]', '[date]'] as const

/** 压缩档位 → JPEG 质量值。PNG/WebP 忽略。 */
const JPEG_QUALITY: Readonly<Record<ExportQuality, number>> = {
  original: 95,
  high: 85,
  medium: 70,
  small: 50,
}

/** 当前格式下压缩档位是否真的有效。面板据此置灰，而不是给一个不起作用的旋钮。 */
export function isExportQualityEffective(format: ExportFormat): boolean {
  return format === 'image/jpeg' || format === 'image/webp'
}

/** 档位对应的质量数值；无损格式（PNG）返回 undefined，避免传无意义的参数。 */
export function exportQualityFor(format: ExportFormat, quality: ExportQuality): number | undefined {
  return isExportQualityEffective(format) ? JPEG_QUALITY[quality] : undefined
}

/** 格式 → 文件扩展名（不含点）。 */
export function exportExtensionFor(format: ExportFormat): string {
  if (format === 'image/jpeg') return 'jpg'
  if (format === 'image/webp') return 'webp'
  return 'png'
}

/**
 * 去掉路径分隔符与控制字符，得到一个能落盘的名字。
 *
 * 非法字符替换成 `_` 而不是删除：删除会把 `a/b` 变成 `ab`，两个不同名字相撞。
 */
export function safeExportFileName(name: string, fallback = 'untitled'): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim()
  return cleaned.length > 0 ? cleaned : fallback
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** 把模板渲染成文件名（不含扩展名）。 */
export function renderExportFileName(
  template: string,
  documentName: string,
  now: Date = new Date(),
): string {
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  const rendered = template
    .replace(/\[filename\]/g, safeExportFileName(documentName))
    .replace(/\[datetime\]/g, `${date}-${time}`)
    .replace(/\[date\]/g, date)
    .trim()
  // 模板可能被删空或只剩分隔符——回退到文档名，别产出无名文件。
  return safeExportFileName(rendered.length > 0 ? rendered : documentName)
}

/** 把面板选项翻译成导出 API 需要的背景参数。 */
export function toExportBackground(options: ExportOptions): ExportDocumentBackground {
  if (options.background === 'transparent') return { kind: 'transparent' }
  if (options.background === 'custom-color') {
    return { kind: 'custom-color', color: options.customColor ?? '#ffffff' }
  }
  return { kind: 'document' }
}

/**
 * 导出失败时给用户看的文案。
 *
 * 错误码由导出 API 产出，文案跟码放在一起——分开维护时，新增一个错误码很容易
 * 只在编辑器里加、宿主却停留在"导出失败，请重试"。
 */
export function describeExportError(kind: ExportDocumentErrorKind, detail?: string): string {
  const base = ((): string => {
    switch (kind) {
      case 'unavailable':
        return '导出需要 Rust/WASM 运行时，请确认已构建 WASM 产物'
      case 'unsupported':
        return '当前运行时不支持编码该格式'
      case 'missing-assets':
        return '导出失败：有图层或蒙版的资源无法读取'
      default:
        return '导出失败，请重试'
    }
  })()
  // 有 detail 时附在后面：用户看症状，开发者看原因。
  return detail ? `${base}（${detail}）` : base
}
