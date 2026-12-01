import type { EditorDocument } from '../../../core/index.js'
import { resolveDocumentAssetUrl } from '../../../core/assets/local-assets.js'
import {
  composeDocumentImage,
  createBrowserWandRasterizer,
  prepareWandCompositionAssets,
} from '../../selection/selection-wand.js'
import { decodeSelectionPixels } from '../../selection/selection-coverage-source.js'

async function decodeUrl(url: string) {
  try {
    const response = await fetch(url)
    if (!response.ok) return undefined
    const pixels = await decodeSelectionPixels(await response.blob())
    return { width: pixels.width, height: pixels.height, data: pixels.data }
  } catch {
    return undefined
  }
}

/** 文档资产解析（data URL / 外链 / 矢量蒙版 data URL）——与导出/魔棒同一套浏览器解码。 */
function createSampleResolver(document: EditorDocument) {
  const assetUrl = (assetId: string): string | undefined => {
    const source = document.assets[assetId]?.source
    if (!source) return undefined
    return resolveDocumentAssetUrl({ source })
  }
  return {
    loadAsset: async (assetId: string) => {
      const url = assetUrl(assetId)
      return url ? decodeUrl(url) : undefined
    },
    loadDataUrl: async (url: string) => decodeUrl(url),
  }
}

/**
 * CUT-07-EYEDROPPER：取色器采样。
 *
 * 从**文档原生分辨率**的完整合成（`composeDocumentImage`，与导出/魔棒同源）取像素，
 * 因此不受视口 zoom/pan、选区覆盖层或 UI 影响。透明像素返回 `undefined`。
 */
export function rgbaToCssHex(pixel: readonly number[]): string | undefined {
  const red = pixel[0] ?? 0
  const green = pixel[1] ?? 0
  const blue = pixel[2] ?? 0
  const alpha = pixel[3] ?? 0
  if (alpha === 0) return undefined
  const toHex = (value: number): string => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')
  return `#${toHex(red)}${toHex(green)}${toHex(blue)}`
}

export async function sampleDocumentColor(
  document: EditorDocument,
  point: { readonly x: number; readonly y: number },
): Promise<string | undefined> {
  const x = Math.floor(point.x)
  const y = Math.floor(point.y)
  if (x < 0 || y < 0 || x >= document.canvas.width || y >= document.canvas.height) return undefined
  const prepared = await prepareWandCompositionAssets(document, createSampleResolver(document))
  const composed = await composeDocumentImage({
    document,
    images: prepared.images,
    maskImages: prepared.maskImages,
    layerImages: prepared.layerImages,
    rasterizer: createBrowserWandRasterizer(),
  })
  const offset = (y * composed.image.width + x) * 4
  return rgbaToCssHex([
    composed.image.data[offset] ?? 0,
    composed.image.data[offset + 1] ?? 0,
    composed.image.data[offset + 2] ?? 0,
    composed.image.data[offset + 3] ?? 0,
  ])
}
