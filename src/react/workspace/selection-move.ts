import { AssetResolver } from '../../core/assets/asset-resolver.js'
import { createDuplicateLayerPatches } from '../../core/document/layer-tree.js'
import type { EditorDocument } from '../../core/index.js'
import type { DocumentPatch } from '../../engine/types.js'

/**
 * 把选区内的像素搬到新位置。
 *
 * ## 语义
 *
 * 只搬选区**内部**的像素：原位置留空（透明），选区内容按偏移重绘。
 * 与"移动图层"不同——图层变换不变，改的是像素内容本身。
 *
 * ## 为什么在 canvas 上做
 *
 * 这是纯粹的像素搬运：擦除 + 重绘 + 合成，不需要处理器参与。
 * 走 Rust 只会多一次序列化往返，还得为它定义一套输入协议。
 */
export interface MoveSelectionPixelsInput {
  readonly document: EditorDocument
  readonly layerId: string
  /** 已确认选区的掩膜（文档像素空间的灰度画布）。 */
  readonly selectionMask: HTMLCanvasElement
  /** 文档坐标下的位移。 */
  readonly offset: { x: number; y: number }
}

/** 图层变换：文档点 → 图层资产像素。与指针工具的命中判断保持同一套换算。 */
function documentToAsset(document: EditorDocument, layerId: string): (point: { x: number; y: number }) => { x: number; y: number } {
  const layer = document.layers[layerId]
  if (!layer) return (point) => point
  const { transform } = layer
  const scaleX = transform.scaleX || 1
  const scaleY = transform.scaleY || 1
  return (point) => ({
    x: (point.x - transform.x) / scaleX,
    y: (point.y - transform.y) / scaleY,
  })
}

export async function buildMovedSelectionAsset(
  input: MoveSelectionPixelsInput,
): Promise<{ dataUrl: string; width: number; height: number } | undefined> {
  const { document, layerId, selectionMask, offset } = input
  const layer = document.layers[layerId]
  if (!layer || layer.type !== 'image' || (offset.x === 0 && offset.y === 0)) return undefined

  const layerAsset = document.assets[layer.assetId]
  if (!layerAsset) return undefined

  const resolved = await new AssetResolver().resolve(layerAsset)
  let layerImage: ImageBitmap | HTMLImageElement
  try {
    layerImage = await createImageBitmap(resolved.blob)
  } catch {
    // SVG 资源在 Chromium 下不能稳定 createImageBitmap；用 HTMLImage 兜底。
    const url = URL.createObjectURL(resolved.blob)
    try {
      layerImage = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image()
        image.onload = () => resolve(image)
        image.onerror = () => reject(new Error('selection move: layer image decode failed'))
        image.src = url
      })
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  const width = layerImage instanceof HTMLImageElement ? (layerImage.naturalWidth || layerImage.width) : layerImage.width
  const height = layerImage instanceof HTMLImageElement ? (layerImage.naturalHeight || layerImage.height) : layerImage.height
  const scaleX = layerAsset.width ? width / layerAsset.width : 1
  const scaleY = layerAsset.height ? height / layerAsset.height : 1

  const makeCanvas = (): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } => {
    const canvas = globalThis.document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('selection move: 2d context unavailable')
    return { canvas, context }
  }

  // 蒙版：把文档空间的选区按图层变换映射到资产像素空间。
  const toAsset = documentToAsset(document, layerId)
  const origin = toAsset({ x: 0, y: 0 })
  const { canvas: maskCanvas, context: maskContext } = makeCanvas()
  maskContext.setTransform(1 / (layer.transform.scaleX || 1) * scaleX, 0, 0, 1 / (layer.transform.scaleY || 1) * scaleY, origin.x * scaleX, origin.y * scaleY)
  maskContext.drawImage(selectionMask, 0, 0)

  const { canvas: resultCanvas, context: resultContext } = makeCanvas()
  resultContext.drawImage(layerImage, 0, 0)

  // 原位置留空：用蒙版把选区内容挖掉。
  resultContext.globalCompositeOperation = 'destination-out'
  resultContext.drawImage(maskCanvas, 0, 0)

  // 选区内容按偏移重绘到新位置。
  const { canvas: contentCanvas, context: contentContext } = makeCanvas()
  contentContext.drawImage(layerImage, 0, 0)
  contentContext.globalCompositeOperation = 'destination-in'
  contentContext.drawImage(maskCanvas, 0, 0)

  resultContext.globalCompositeOperation = 'source-over'
  resultContext.drawImage(contentCanvas, Math.round(offset.x), Math.round(offset.y))

  return { dataUrl: resultCanvas.toDataURL('image/png'), width, height }
}


/**
 * 浮动预览：把"选区内的像素"画到一张**文档尺寸**的画布上。
 *
 * 拖动时先把这个画布作为图片跟着指针走，松手才真正合成。
 * 用文档尺寸而不是选区尺寸，是为了让定位只需要一次平移——图片本身就摆在文档原点，
 * 叠层只要按 pan/zoom 摆好，拖动时改 transform 即可，不必每帧换算图层变换。
 */
export async function buildSelectionPreview(input: {
  document: EditorDocument
  layerId: string
  selectionMask: HTMLCanvasElement
}): Promise<string | undefined> {
  const { document, layerId, selectionMask } = input
  const layer = document.layers[layerId]
  if (!layer || layer.type !== 'image') return undefined
  const layerAsset = document.assets[layer.assetId]
  if (!layerAsset) return undefined

  const resolved = await new AssetResolver().resolve(layerAsset)
  let image: ImageBitmap | HTMLImageElement
  try {
    image = await createImageBitmap(resolved.blob)
  } catch {
    const url = URL.createObjectURL(resolved.blob)
    try {
      image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image()
        element.onload = () => resolve(element)
        element.onerror = () => reject(new Error('selection move preview: image decode failed'))
        element.src = url
      })
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  const width = Math.max(1, Math.round(document.canvas.width))
  const height = Math.max(1, Math.round(document.canvas.height))
  const canvas = globalThis.document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return undefined

  const { transform } = layer
  context.save()
  context.translate(transform.x, transform.y)
  context.scale(transform.scaleX || 1, transform.scaleY || 1)
  context.drawImage(image, 0, 0)
  context.restore()

  // 只保留选区内的部分。
  context.globalCompositeOperation = 'destination-in'
  context.drawImage(selectionMask, 0, 0)
  return canvas.toDataURL('image/png')
}


/** 选区指针拖动预览：原位挖洞图 + 选中内容图（均为文档尺寸）。 */
export async function buildSelectionMovePreviews(input: {
  document: EditorDocument
  layerId: string
  selectionMask: HTMLCanvasElement
}): Promise<{ base: string; content: string } | undefined> {
  const { document, layerId, selectionMask } = input
  const layer = document.layers[layerId]
  if (!layer || layer.type !== 'image') return undefined
  const layerAsset = document.assets[layer.assetId]
  if (!layerAsset) return undefined
  const resolved = await new AssetResolver().resolve(layerAsset)
  let image: ImageBitmap | HTMLImageElement
  try {
    image = await createImageBitmap(resolved.blob)
  } catch {
    const url = URL.createObjectURL(resolved.blob)
    try {
      image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image()
        element.onload = () => resolve(element)
        element.onerror = () => reject(new Error('selection move preview: image decode failed'))
        element.src = url
      })
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  const width = Math.max(1, Math.round(document.canvas.width))
  const height = Math.max(1, Math.round(document.canvas.height))
  const make = (): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } => {
    const canvas = globalThis.document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('selection move preview: 2d context unavailable')
    return { canvas, context }
  }
  const drawLayer = (context: CanvasRenderingContext2D): void => {
    const { transform } = layer
    context.save()
    context.translate(transform.x, transform.y)
    context.scale(transform.scaleX || 1, transform.scaleY || 1)
    context.drawImage(image, 0, 0)
    context.restore()
  }
  const base = make()
  drawLayer(base.context)
  base.context.globalCompositeOperation = 'destination-out'
  base.context.drawImage(selectionMask, 0, 0)
  const content = make()
  drawLayer(content.context)
  content.context.globalCompositeOperation = 'destination-in'
  content.context.drawImage(selectionMask, 0, 0)
  return { base: base.canvas.toDataURL('image/png'), content: content.canvas.toDataURL('image/png') }
}

/**
 * canvas → data URL，但**不阻塞主线程**。
 *
 * `toDataURL` 是同步的：7008×4672 的 PNG 编码会把界面冻住一秒以上。
 * `toBlob` 把编码放到浏览器内部线程，再由 FileReader 异步转成 data URL——
 * 总耗时相近，但期间界面仍然能响应。
 */
async function canvasToDataUrlAsync(canvas: HTMLCanvasElement): Promise<string> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) return canvas.toDataURL('image/png')
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('read failed'))
    reader.readAsDataURL(blob)
  })
}

/** 统计掩膜的包围盒（只算非零覆盖）。 */
function maskBounds(mask: HTMLCanvasElement): { x: number; y: number; width: number; height: number } | undefined {
  const context = mask.getContext('2d', { willReadFrequently: true })
  if (!context) return undefined
  const { data } = context.getImageData(0, 0, mask.width, mask.height)
  let minX = mask.width
  let minY = mask.height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < mask.height; y += 1) {
    for (let x = 0; x < mask.width; x += 1) {
      if ((data[(y * mask.width + x) * 4 + 3] ?? 0) === 0) continue
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
    }
  }
  if (maxX < minX || maxY < minY) return undefined
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
}

/**
 * 把选区内像素**剪切到新图层**，并在原图层上挖洞。
 *
 * 这是 PS 的"通过剪切的图层"：松手不再重写整张图（那要 ~500ms 的 PNG 编码），
 * 而是新增一个元素。好处是移动后的内容仍然是独立对象——可以再拖、可以删，
 * 撤销之后也还在。
 *
 * 原位留空用**反相蒙版**实现，同样不碰像素。
 */
export async function buildCutToLayerPatches(input: {
  document: EditorDocument
  layerId: string
  selectionMask: HTMLCanvasElement
  offset: { x: number; y: number }
}): Promise<{ patches: DocumentPatch[]; newLayerId: string } | undefined> {
  const { document, layerId, selectionMask, offset } = input
  const layer = document.layers[layerId]
  if (!layer || layer.type !== 'image') return undefined
  const layerAsset = document.assets[layer.assetId]
  if (!layerAsset) return undefined
  // 原图层已有蒙版时不动它的蒙版，避免悄悄覆盖用户设置。
  if (layer.mask) return undefined

  const bounds = maskBounds(selectionMask)
  if (!bounds) return undefined

  const image = await new AssetResolver().resolve(layerAsset).then((asset) => createImageBitmap(asset.blob))
  const { transform } = layer
  const crop = globalThis.document.createElement('canvas')
  crop.width = bounds.width
  crop.height = bounds.height
  const context = crop.getContext('2d')
  if (!context) return undefined
  // 内容按图层变换画到裁剪框里。
  context.save()
  context.translate(transform.x - bounds.x, transform.y - bounds.y)
  context.scale(transform.scaleX || 1, transform.scaleY || 1)
  context.drawImage(image, 0, 0)
  context.restore()
  // 只保留选区形状。
  context.globalCompositeOperation = 'destination-in'
  context.drawImage(selectionMask, -bounds.x, -bounds.y)

  const duplicated = createDuplicateLayerPatches(document, layerId)
  const duplicatedId = duplicated.duplicatedLayerId
  if (!duplicatedId) return undefined

  const contentAssetId = `${layerId}:cut:${Date.now()}`
  const maskAssetId = `${layerId}:cut-mask:${Date.now()}`
  /*
   * 蒙版资产必须按**亮度**编码：引擎把蒙版当灰度图读，alpha 通道不参与判定。
   * selectionMask 是 alpha 编码（用于裁剪合成），这里转一次。
   */
  const luminanceMask = globalThis.document.createElement('canvas')
  luminanceMask.width = selectionMask.width
  luminanceMask.height = selectionMask.height
  const luminanceContext = luminanceMask.getContext('2d')
  if (!luminanceContext) return undefined
  luminanceContext.drawImage(selectionMask, 0, 0)
  const maskPixels = luminanceContext.getImageData(0, 0, luminanceMask.width, luminanceMask.height)
  for (let index = 0; index < maskPixels.data.length; index += 4) {
    const alpha = maskPixels.data[index + 3] ?? 0
    maskPixels.data[index] = alpha
    maskPixels.data[index + 1] = alpha
    maskPixels.data[index + 2] = alpha
    maskPixels.data[index + 3] = 255
  }
  luminanceContext.putImageData(maskPixels, 0, 0)
  /*
   * 蒙版降采样。
   *
   * 空洞边缘不需要 7008px 的精度：蒙版按长边压到 2048 后再编码，
   * PNG 体积降一个数量级，写进文档时不再产生几十 MB 的 base64 字符串。
   * 蒙版由引擎拉伸回原尺寸，边缘只会软一点点。
   */
  const MASK_MAX_EDGE = 2048
  const scale = Math.min(1, MASK_MAX_EDGE / Math.max(luminanceMask.width, luminanceMask.height))
  const encodedMask = scale < 1
    ? (() => {
        const scaled = globalThis.document.createElement('canvas')
        scaled.width = Math.max(1, Math.round(luminanceMask.width * scale))
        scaled.height = Math.max(1, Math.round(luminanceMask.height * scale))
        const scaledContext = scaled.getContext('2d')
        if (!scaledContext) return luminanceMask
        scaledContext.imageSmoothingQuality = 'high'
        scaledContext.drawImage(luminanceMask, 0, 0, scaled.width, scaled.height)
        return scaled
      })()
    : luminanceMask
  const maskUrl = await canvasToDataUrlAsync(encodedMask)

  return { newLayerId: duplicatedId, patches: [
    { op: 'add', path: ['assets', contentAssetId], value: {
      id: contentAssetId,
      kind: 'image',
      mimeType: 'image/png',
      source: { kind: 'data', data: await canvasToDataUrlAsync(crop) },
      width: bounds.width,
      height: bounds.height,
    } },
    { op: 'add', path: ['assets', maskAssetId], value: {
      id: maskAssetId,
      kind: 'image',
      mimeType: 'image/png',
      source: { kind: 'data', data: maskUrl },
      width: encodedMask.width,
      height: encodedMask.height,
    } },
    ...duplicated.patches,
    { op: 'replace', path: ['layers', duplicatedId, 'assetId'], value: contentAssetId },
    { op: 'replace', path: ['layers', duplicatedId, 'size'], value: { width: bounds.width, height: bounds.height } },
    { op: 'replace', path: ['layers', duplicatedId, 'transform'], value: {
      ...transform,
      x: transform.x + bounds.x + offset.x,
      y: transform.y + bounds.y + offset.y,
    } },
    { op: 'replace', path: ['layers', duplicatedId, 'name'], value: `${layer.name} · 局部` },
    /*
     * 原位挖洞：反相蒙版，不重写像素。
     *
     * 用 `add` 而不是 `replace`：走到这里时原图层一定没有 mask 字段，
     * `replace` 一个不存在的路径会直接抛错（Cannot replace missing path）。
     */
    { op: 'add', path: ['layers', layerId, 'mask'], value: {
      id: `${layerId}:cut-hole`,
      assetId: maskAssetId,
      enabled: true,
      inverted: true,
      mode: 'luminance' as const,
      revision: { id: maskAssetId, origin: 'human' as const, sourceRevision: layerAsset.checksum ?? '' },
    } },
  ] }
}
