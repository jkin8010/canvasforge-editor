/**
 * 贴图纹理选择（TEX-01 产品化）。
 *
 * ## 问题
 *
 * 内置棋盘格只够验收，真实使用必须能选自己的图。
 *
 * ## 两种来源
 *
 * 1. **文档已有资产**：直接列出可用的图像资产，零拷贝、不产生新数据。
 * 2. **本地文件**：读成 data URL 并注册为新资产。
 *
 * ## 为什么注册成 data URL 而不是 blob URL
 *
 * 文档资产需要可序列化（保存 `.canvasforge`、undo/redo 重放）。blob URL 随页面生命周期失效，
 * 存进文档会让撤销后的重放拿到死链。
 *
 * ## 尺寸上限
 *
 * 纹理最终要全部解码进内存参与采样。过大的纹理会拖垮 200ms 级的交互，
 * 这里在**导入时**就拒绝而不是等到合成阶段失败。
 */

import type { DocumentAsset, EditorDocument } from '../../core/index.js'

/** 可作为纹理的资产最小信息。 */
export interface TextureAssetOption {
  readonly assetId: string
  readonly label: string
  readonly width: number
  readonly height: number
  readonly revision: string
  /** 是否来自内置示例（用于在 UI 上区分）。 */
  readonly builtin: boolean
}

/** 纹理像素数上限（含）。超出则拒绝导入。 */
export const MAX_TEXTURE_PIXELS = 4096 * 4096

/** 单个纹理文件字节上限（含）。 */
export const MAX_TEXTURE_BYTES = 32 * 1024 * 1024

export type TextureImportFailure =
  | 'unsupported-type'
  | 'too-large'
  | 'too-many-pixels'
  | 'undecodable'

/**
 * 在保持宽高比的前提下，算出建议的目标尺寸。
 *
 * 只说"超出上限"用户无从下手；给出**具体数字**（例如 7008×4672 → 4096×2731）
 * 才能让用户直接去缩图。上限按 `MAX_TEXTURE_PIXELS` 的边长等价换算。
 */
export function suggestTextureSize(width: number, height: number): { width: number; height: number } {
  const pixels = width * height
  if (pixels <= MAX_TEXTURE_PIXELS) return { width, height }
  const maxEdge = Math.floor(Math.sqrt(MAX_TEXTURE_PIXELS))
  // 长边贴到 maxEdge，短边等比缩放；至少 1 像素。
  const ratio = maxEdge / Math.max(width, height)
  return {
    width: Math.max(1, Math.floor(width * ratio)),
    height: Math.max(1, Math.floor(height * ratio)),
  }
}

export type TextureImportResult =
  | { readonly ok: true; readonly asset: TextureAssetOption; readonly dataUrl: string }
  | {
      readonly ok: false
      readonly reason: TextureImportFailure
      readonly message: string
      /** `too-many-pixels` 时给出建议目标尺寸（保持宽高比）。 */
      readonly suggestion?: { readonly width: number; readonly height: number }
      /** `too-many-pixels` 时给出用户图片的实际尺寸。 */
      readonly actual?: { readonly width: number; readonly height: number }
    }

/**
 * 列出文档里可作为纹理的资产。
 *
 * 只收位图：SVG 需要栅格化才能逐像素采样，与贴图入口的拒绝策略保持一致。
 * 同时排除**当前正在被贴图的目标图层资产**——用主体自己当纹理没有意义，
 * 而且会让"排除自身"的推理变得混乱。
 */
export function listTextureAssets(
  document: EditorDocument,
  options: {
    readonly excludeAssetId?: string
    readonly builtinAssetIds?: readonly string[]
    /**
     * 额外的候选（例如内置示例纹理）。
     *
     * 必须支持：文档里可能只有主体一个资产，若只列文档资产，排除主体后列表为空，
     * 用户就**没有任何可用的起点**——连"试试贴图"都做不到。
     */
    readonly extraAssets?: readonly TextureAssetOption[]
  } = {},
): readonly TextureAssetOption[] {
  const builtin = new Set(options.builtinAssetIds ?? [])
  const result: TextureAssetOption[] = []
  const assets = document.assets as Record<string, DocumentAsset | undefined>
  for (const [assetId, asset] of Object.entries(assets)) {
    if (!asset) continue
    if (assetId === options.excludeAssetId) continue
    if (asset.mimeType === 'image/svg+xml') continue
    const width = asset.width
    const height = asset.height
    if (!(typeof width === 'number' && width > 0 && typeof height === 'number' && height > 0)) continue
    result.push({
      assetId,
      label: `${assetId} · ${width}×${height}`,
      width,
      height,
      revision: asset.checksum ?? '',
      builtin: builtin.has(assetId),
    })
  }
  // 合并额外候选；同 id 以文档内资产为准（文档是事实源）。
  const seen = new Set(result.map((asset) => asset.assetId))
  for (const extra of options.extraAssets ?? []) {
    if (seen.has(extra.assetId)) continue
    if (extra.assetId === options.excludeAssetId) continue
    seen.add(extra.assetId)
    result.push(extra)
  }

  // 内置纹理排前面：它是"没有素材时也能试"的默认项。
  return result.sort((left, right) => {
    if (left.builtin !== right.builtin) return left.builtin ? -1 : 1
    return left.assetId.localeCompare(right.assetId)
  })
}

/** 读取图片文件尺寸（不解码像素，只读元数据）。 */
export function readImageFileSize(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      const width = image.naturalWidth
      const height = image.naturalHeight
      URL.revokeObjectURL(url)
      resolve({ width, height })
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('undecodable'))
    }
    image.src = url
  })
}

/** 把文件读成 data URL。 */
export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('undecodable'))
    reader.readAsDataURL(file)
  })
}

/**
 * 校验并准备一个本地纹理文件。
 *
 * 失败返回结构化原因，供 UI 给出**可区分**的提示；不要把所有失败都显示成"导入失败"。
 */
export async function prepareTextureFile(
  file: File,
  options: { readonly assetId: string; readonly label?: string } = { assetId: '' },
): Promise<TextureImportResult> {
  const mimeType = file.type || 'application/octet-stream'
  const supported = mimeType === 'image/png' || mimeType === 'image/jpeg' || mimeType === 'image/webp'
  if (!supported) {
    return {
      ok: false,
      reason: 'unsupported-type',
      message: `Unsupported texture type "${mimeType}". Use PNG, JPEG or WebP.`,
    }
  }
  if (file.size > MAX_TEXTURE_BYTES) {
    return {
      ok: false,
      reason: 'too-large',
      message: `Texture file is ${Math.round(file.size / 1024 / 1024)} MiB, over the ${MAX_TEXTURE_BYTES / 1024 / 1024} MiB limit.`,
    }
  }

  let size: { width: number; height: number }
  try {
    size = await readImageFileSize(file)
  } catch {
    return { ok: false, reason: 'undecodable', message: 'Texture image could not be decoded.' }
  }
  if (size.width * size.height > MAX_TEXTURE_PIXELS) {
    return {
      ok: false,
      reason: 'too-many-pixels',
      message: 'Texture has too many pixels.',
      // 附带建议尺寸，UI 据此给出「缩到 4096×2731 再试」的明确指引。
      suggestion: suggestTextureSize(size.width, size.height),
      actual: size,
    }
  }

  let dataUrl: string
  try {
    dataUrl = await readFileAsDataUrl(file)
  } catch {
    return { ok: false, reason: 'undecodable', message: 'Texture file could not be read.' }
  }

  return {
    ok: true,
    dataUrl,
    asset: {
      assetId: options.assetId,
      label: options.label ?? file.name,
      width: size.width,
      height: size.height,
      revision: `texture-${file.size}`,
      builtin: false,
    },
  }
}

/** 从 data URL 解析 MIME 类型；无法解析时退回 `image/png`。 */
export function mimeTypeFromDataUrl(dataUrl: string): string {
  const match = /^data:([^;,]+)[;,]/.exec(dataUrl)
  return match?.[1] ?? 'image/png'
}

/** 读取 data URL 图片的像素尺寸；失败返回 `undefined`（不阻塞导入）。 */
export function readImageFileSizeFromDataUrl(dataUrl: string): Promise<{ width: number; height: number } | undefined> {
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight })
    image.onerror = () => resolve(undefined)
    image.src = dataUrl
  })
}
