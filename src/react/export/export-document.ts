import type { EditorDocument } from '../../core/index.js'
import { resolveDocumentAssetUrl } from '../../core/assets/local-assets.js'
import type { ImageProcessor } from '../../processor/index.js'
import {
  composeDocumentImage,
  createBrowserWandRasterizer,
  prepareWandCompositionAssets,
  type RgbaImage,
  type WandAssetResolver,
  type WandRasterizer,
} from '../selection/selection-wand.js'
import { decodeSelectionPixels } from '../selection/selection-coverage-source.js'
import { cropRgbaImage } from '../crop/crop-rgba.js'
import { readTrim } from '../crop/trim-document.js'
import { encodeWithSquoosh } from './squoosh-encode.js'

/**
 * E2-EXPORT-01：文档离屏 PNG 导出。
 *
 * 管线（**纯读**，不写文档/History/选区）：
 * 1. `composeDocumentImage` 在**文档原生尺寸**上合成全部可见内容（画布背景、组/继承蒙版、
 *    栅格+矢量蒙版、shape/text、blend/opacity）；合成源是文档模型本身，因此天然不包含
 *    选区 ants/网格/手柄等编辑器覆盖层，也不受视口 zoom/pan/DPR 影响；
 * 2. RGBA → 中间 PNG Blob（浏览器只承担"RGBA → PNG 中间光栅"，本模块默认实现）；
 * 3. `processor.export({ source, format:'image/png' })` 得到**最终** Blob（Rust/WASM 编码）。
 *
 * 没有 processor / 没有 export 能力时返回结构化失败，**绝不**用 Canvas 作为最终编码
 * 的静默降级。
 */
/**
 * 失败错误码（稳定，用于 i18n 映射；**不要**把内部异常文本直接展示给用户）。
 * - `unavailable`：没有 Rust/WASM processor（或缺少 export 能力）；
 * - `unsupported`：processor 不支持 PNG 编码；
 * - `missing-assets`：合成所需资产/蒙版无法读取（导出必须失败，禁止缺层成功）；
 * - `failed`：合成/编码/处理器失败。
 */
export type ExportDocumentErrorKind = 'unavailable' | 'unsupported' | 'missing-assets' | 'failed'

export interface ExportDocumentFailure {
  readonly ok: false
  readonly error: ExportDocumentErrorKind
  /** 内部诊断信息（可选，UI 只作为次要信息展示，不作为主文案）。 */
  readonly detail?: string
}

export interface ExportDocumentSuccess {
  readonly ok: true
  readonly blob: Blob
  readonly width: number
  readonly height: number
  readonly byteLength: number
}

export type ExportDocumentResult = ExportDocumentSuccess | ExportDocumentFailure

/** CUT-EXPORT-01：导出背景策略（默认 document 保持既有行为）。 */
export type ExportDocumentBackground =
  | { readonly kind: 'document' }
  | { readonly kind: 'transparent' }
  | { readonly kind: 'custom-color'; readonly color: string }
  | { readonly kind: 'custom-image'; readonly image: RgbaImage; readonly fit?: 'cover' | 'stretch' }

export const DEFAULT_EXPORT_BACKGROUND: ExportDocumentBackground = { kind: 'document' }

interface Rgba { r: number; g: number; b: number; a: number }

function parseHexColor(value: string): Rgba | undefined {
  const raw = value.trim().replace(/^#/, '')
  if (!/^[0-9a-f]{3,8}$/i.test(raw)) return undefined
  const expand = raw.length === 3 || raw.length === 4
    ? raw.split('').map((part) => part + part).join('')
    : raw
  if (expand.length !== 6 && expand.length !== 8) return undefined
  const r = parseInt(expand.slice(0, 2), 16)
  const g = parseInt(expand.slice(2, 4), 16)
  const b = parseInt(expand.slice(4, 6), 16)
  const a = expand.length === 8 ? parseInt(expand.slice(6, 8), 16) / 255 : 1
  return { r, g, b, a }
}

/** Alpha=0 的像素 RGB 统一为 0（透明导出的确定性规范）。 */
export function canonicalizeTransparentRgb(image: RgbaImage): RgbaImage {
  const output: RgbaImage = { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) }
  for (let index = 0; index < output.data.length; index += 4) {
    if (output.data[index + 3] === 0) {
      output.data[index] = 0
      output.data[index + 1] = 0
      output.data[index + 2] = 0
    }
  }
  return output
}

/** 自定义背景取样（cover 居中裁切，或 stretch 拉伸到画布尺寸）。 */
function customImagePixel(image: RgbaImage, x: number, y: number, width: number, height: number, fit: 'cover' | 'stretch'): Rgba {
  if (fit === 'stretch') {
    const sx = Math.min(image.width - 1, Math.floor(x / width * image.width))
    const sy = Math.min(image.height - 1, Math.floor(y / height * image.height))
    const index = (sy * image.width + sx) * 4
    return { r: image.data[index]!, g: image.data[index + 1]!, b: image.data[index + 2]!, a: image.data[index + 3]! / 255 }
  }
  const scale = Math.max(width / image.width, height / image.height)
  const drawWidth = image.width * scale
  const drawHeight = image.height * scale
  const offsetX = (width - drawWidth) / 2
  const offsetY = (height - drawHeight) / 2
  const sx = Math.min(image.width - 1, Math.max(0, Math.floor((x - offsetX) / scale)))
  const sy = Math.min(image.height - 1, Math.max(0, Math.floor((y - offsetY) / scale)))
  const index = (sy * image.width + sx) * 4
  return { r: image.data[index]!, g: image.data[index + 1]!, b: image.data[index + 2]!, a: image.data[index + 3]! / 255 }
}

/** 把内容（straight alpha）合成到自定义/透明背景上。 */
export function applyExportBackground(
  content: RgbaImage,
  background: ExportDocumentBackground,
): RgbaImage {
  if (background.kind === 'document') return content
  if (background.kind === 'transparent') return canonicalizeTransparentRgb(content)
  const output: RgbaImage = { width: content.width, height: content.height, data: new Uint8ClampedArray(content.data.length) }
  const color = background.kind === 'custom-color' ? parseHexColor(background.color) : undefined
  for (let index = 0; index < content.data.length; index += 4) {
    const x = (index / 4) % content.width
    const y = Math.floor(index / 4 / content.width)
    const pixel = background.kind === 'custom-image'
      ? customImagePixel(background.image, x, y, content.width, content.height, background.fit ?? 'cover')
      : color ?? { r: 0, g: 0, b: 0, a: 1 }
    const alpha = content.data[index + 3]! / 255
    const outAlpha = alpha + pixel.a * (1 - alpha)
    if (outAlpha <= 0) continue
    output.data[index] = Math.round((content.data[index]! * alpha + pixel.r * pixel.a * (1 - alpha)) / outAlpha)
    output.data[index + 1] = Math.round((content.data[index + 1]! * alpha + pixel.g * pixel.a * (1 - alpha)) / outAlpha)
    output.data[index + 2] = Math.round((content.data[index + 2]! * alpha + pixel.b * pixel.a * (1 - alpha)) / outAlpha)
    output.data[index + 3] = Math.round(outAlpha * 255)
  }
  return canonicalizeTransparentRgb(output)
}

export interface ExportDocumentInput {
  readonly document: EditorDocument
  /** 仅需 `export` 能力（便于单测注入 fake processor）；缺失即为 unavailable。 */
  readonly processor?: Pick<ImageProcessor, 'export'> | null
  /** 资产解析（默认浏览器 fetch/decode；单测注入假实现）。 */
  readonly resolver?: WandAssetResolver
  /** shape/text 光栅化器（默认浏览器 Canvas2D；单测可注入）。 */
  readonly rasterizer?: WandRasterizer
  /** RGBA → 中间 PNG Blob（默认浏览器 Canvas；单测可注入以捕获中间像素）。 */
  readonly encodePng?: (image: RgbaImage) => Promise<Blob>
  /** CUT-EXPORT-01：背景策略；缺省 document 兼容旧行为。 */
  readonly background?: ExportDocumentBackground
  /**
   * 目标格式；缺省 PNG。
   *
   * 转码由 Rust/WASM 完成：JPEG 有损（`quality` 生效），WebP 无损。
   */
  readonly format?: ExportFormat
  /** JPEG/WebP 质量（1–100）。 */
  readonly quality?: number
  /**
   * 原生引擎渲染回调（优先于 compose 合成）。
   * `transparent` 为 true 时页面背景不参与渲染，由 `background` 策略补齐。
   */
  readonly renderRgba?: (options: { transparent: boolean }) => Promise<RgbaImage | undefined>
}

/** 导出格式（MIME）。 */
export type ExportFormat = 'image/png' | 'image/jpeg' | 'image/webp'

/** 浏览器默认：RGBA → PNG 中间光栅。仅作中间格式，最终编码由 processor 完成。 */
export async function encodePngWithCanvas(image: RgbaImage): Promise<Blob> {
  const pixels = new Uint8ClampedArray(image.data)
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(image.width, image.height)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('OffscreenCanvas 2D context unavailable')
    context.putImageData(new ImageData(pixels, image.width, image.height), 0, 0)
    return await canvas.convertToBlob({ type: 'image/png' })
  }
  if (typeof document === 'undefined') throw new Error('Canvas PNG encoder unavailable')
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D context unavailable')
  context.putImageData(new ImageData(pixels, image.width, image.height), 0, 0)
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Canvas PNG encoding failed'))), 'image/png')
  })
}

/**
 * 文档资产 → 源像素的浏览器默认解析（data URL / 外链；矢量蒙版投影同样是 data URL）。
 * FIX-EXPORT-RACE：文档通过**闭包**绑定，禁止模块级共享——并发的两个导出会互相串读/清空。
 */
export function createBrowserAssetResolver(
  document: EditorDocument,
  decodeUrlOverride?: (url: string) => Promise<RgbaImage | undefined>,
): WandAssetResolver {
  const decodeUrl = decodeUrlOverride ?? (async (url: string): Promise<RgbaImage | undefined> => {
    try {
      const response = await fetch(url)
      if (!response.ok) return undefined
      const pixels = await decodeSelectionPixels(await response.blob())
      return { width: pixels.width, height: pixels.height, data: pixels.data }
    } catch {
      return undefined
    }
  })
  return {
    loadAsset: async (assetId) => {
      const asset = document.assets[assetId]
      const url = resolveDocumentAssetUrl(asset)
      return url ? decodeUrl(url) : undefined
    },
    loadDataUrl: async (dataUrl) => decodeUrl(dataUrl),
  }
}

export interface ExportDocumentFileNameInput {
  readonly name?: string
  readonly id: string
}

/** 下载文件名：`<name 或 id>.png`（去掉路径分隔符等不安全字符）。 */
export function exportDocumentFileName(input: ExportDocumentFileNameInput): string {
  const raw = (input.name?.trim() || input.id.trim() || 'document').replace(/[\\/:*?"<>|]+/g, '-')
  const safe = raw.replace(/^\.+/, '').trim() || 'document'
  return `${safe}.png`
}

/**
 * 导出文档为图片。
 *
 * `input.format` 决定编码格式（缺省 PNG）：合成始终产出 PNG 中间层，
 * 再由 Rust/WASM 转码成目标格式。
 */
/** 原生导出前只校验“可见图像层/Mask 资产”能否解码，不再展开矢量蒙版投影。 */
function collectVisibleAssetIds(document: EditorDocument): readonly string[] {
  const ids = new Set<string>()
  for (const layer of Object.values(document.layers)) {
    if (layer.visible === false) continue
    if (layer.type === 'image') {
      ids.add(layer.assetId)
      if (layer.mask?.assetId) ids.add(layer.mask.assetId)
    }
  }
  return [...ids]
}

export async function exportDocument(input: ExportDocumentInput): Promise<ExportDocumentResult> {
  if (!input.processor || typeof input.processor.export !== 'function') {
    return { ok: false, error: 'unavailable' }
  }
  const document = input.document
  const width = Math.max(1, Math.round(document.canvas.width))
  const height = Math.max(1, Math.round(document.canvas.height))
  const missing: string[] = []
  const onMissing = (resource: { kind: string; layerId?: string; assetId?: string; referenceId?: string }): void => {
    const reference = resource.assetId ?? resource.referenceId ?? resource.layerId ?? 'unknown'
    const entry = `${resource.kind}:${reference}`
    if (!missing.includes(entry)) missing.push(entry)
  }
  try {
    const background = input.background ?? DEFAULT_EXPORT_BACKGROUND
    const resolver = input.resolver ?? createBrowserAssetResolver(document)
    let composedImage: RgbaImage
    if (input.renderRgba) {
      // 原生渲染：只做资产可用性校验，不再跑一遍 shape/text 光栅化与蒙版合成。
      for (const assetId of collectVisibleAssetIds(document)) {
        if (!(await resolver.loadAsset(assetId))) onMissing({ kind: 'asset', assetId })
      }
      if (missing.length > 0) {
        return { ok: false, error: 'missing-assets', detail: missing.join(', ') }
      }
      const rendered = await input.renderRgba({ transparent: background.kind !== 'document' })
      if (!rendered) return { ok: false, error: 'failed', detail: 'native-render-unavailable' }
      composedImage = applyExportBackground(rendered, background)
    } else {
      const prepared = await prepareWandCompositionAssets(
        document,
        resolver,
        undefined,
        onMissing,
      )
      // FIX-EXPORT-ASSETS：必需资源缺失 ⇒ 失败，绝不允许"缺层 PNG"被当作成功导出。
      if (missing.length > 0) {
        return { ok: false, error: 'missing-assets', detail: missing.join(', ') }
      }
      const composed = await composeDocumentImage({
        document,
        images: prepared.images,
        maskImages: prepared.maskImages,
        layerImages: prepared.layerImages,
        rasterizer: input.rasterizer ?? createBrowserWandRasterizer(),
        background: background.kind === 'document' ? 'document' : 'transparent',
      })
      composedImage = applyExportBackground(composed.image, background)
    }
    // CUT-07-TRIM-01：非破坏 Trim 在导出时裁剪合成 RGBA（不改文档/画布/选区）；
    // 无 trim 元数据时行为完全不变。最终编码仍由 processor（Rust/WASM）完成。
    const trim = readTrim(document)
    const exportedImage = trim ? cropRgbaImage(composedImage, trim) : composedImage
    const format = input.format ?? 'image/png'
    let blob: Blob
    if (format === 'image/jpeg' || format === 'image/webp') {
      // Squoosh（@jsquash）负责有损编码；失败时回退 Rust，保证导出不中断。
      try {
        blob = await encodeWithSquoosh(exportedImage, format, input.quality)
      } catch {
        const intermediate = await (input.encodePng ?? encodePngWithCanvas)(exportedImage)
        blob = await input.processor.export({
          source: { blob: intermediate, width: exportedImage.width, height: exportedImage.height, mimeType: 'image/png' },
          format,
          ...(input.quality === undefined ? {} : { quality: input.quality }),
        })
      }
    } else {
      // PNG 仍走 Rust/WASM 编码器（APNG/索引色等后续能力也在该侧）。
      const intermediate = await (input.encodePng ?? encodePngWithCanvas)(exportedImage)
      blob = await input.processor.export({
        source: { blob: intermediate, width: exportedImage.width, height: exportedImage.height, mimeType: 'image/png' },
        format,
        ...(input.quality === undefined ? {} : { quality: input.quality }),
      })
    }
    if (!(blob instanceof Blob) || blob.size <= 0) {
      return { ok: false, error: 'failed', detail: 'empty-export-blob' }
    }
    return { ok: true, blob, width: exportedImage.width, height: exportedImage.height, byteLength: blob.size }
  } catch (error) {
    return {
      ok: false,
      error: 'failed',
      detail: error instanceof Error ? error.message : undefined,
    }
  }
}

/**
 * @deprecated 用 `exportDocument`。保留别名是因为该方法已发布并被外部引用，
 * 且现在它能导出任意格式，叫 Png 会误导新调用方。
 */
export const exportDocumentPng = exportDocument
