import type { EditorDocument } from '../src/core/index.js'
import {
  composeDocumentImage,
  prepareWandCompositionAssets,
  type RgbaImage,
} from '../src/react/selection/selection-wand.js'

/**
 * FIX-WAND-FULL-COMPOSITE 像素对拍探针（**仅实验室**，且只在 `?wand-parity=1` 时安装）。
 *
 * 目的：E2E 需要把 `composeDocumentImage`（魔棒采样源）与**真实 Leafer 画布像素**
 * 逐点比较。实验室页面可以直接拿到当前文档与浏览器解码能力，因此由 playground 安装
 * 一个只读探针；生产编辑器不引用本模块，也不安装任何全局句柄。
 */

function decodeBlob(blob: Blob): Promise<RgbaImage | undefined> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob)
    const image = new globalThis.Image()
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = image.naturalWidth || image.width
        canvas.height = image.naturalHeight || image.height
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) { resolve(undefined); return }
        context.drawImage(image, 0, 0)
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
        resolve({ width: pixels.width, height: pixels.height, data: pixels.data })
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    image.onerror = () => { URL.revokeObjectURL(url); resolve(undefined) }
    image.src = url
  })
}

async function fetchBlob(url: string): Promise<Blob | undefined> {
  try {
    const response = await fetch(url)
    return response.ok ? await response.blob() : undefined
  } catch {
    return undefined
  }
}

function toBase64(bytes: Uint8ClampedArray): string {
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

export interface WandParityProbe {
  compose(): Promise<{ width: number; height: number; base64: string }>
}

/** 安装只读探针（仅 `?wand-parity=1` 的实验室页面调用）。 */
export function installWandParityProbe(getDocument: () => EditorDocument): void {
  const loadDataUrl = async (dataUrl: string): Promise<RgbaImage | undefined> => {
    const blob = await fetchBlob(dataUrl)
    return blob ? decodeBlob(blob) : undefined
  }
  const loadAsset = async (assetId: string): Promise<RgbaImage | undefined> => {
    const asset = getDocument().assets[assetId]
    const source = asset?.source
    const url = source?.kind === 'data' ? source.data : source?.kind === 'external' ? source.url : undefined
    if (!url) return undefined
    return loadDataUrl(url)
  }
  ;(globalThis as unknown as { __canvasforgeWandParity?: WandParityProbe }).__canvasforgeWandParity = {
    async compose() {
      const document = getDocument()
      const { images, maskImages } = await prepareWandCompositionAssets(document, { loadAsset, loadDataUrl })
      const { image } = await composeDocumentImage({ document, images, maskImages })
      return { width: image.width, height: image.height, base64: toBase64(image.data) }
    },
  }
}
