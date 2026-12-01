import type { EditorDocument } from '../core/index.js'
import type { DocumentPatch } from '../engine/types.js'

/** VIDEO-03：APNG 当前帧导出/作为图层的纯函数。 */
export function safeApngFrameFileName(layerName: string, frameIndex: number): string {
  const base = layerName
    .replace(/\.[^.]+$/, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 100) || 'animation'
  return `${base}-frame-${Math.max(0, Math.floor(frameIndex))}.png`
}

export function framePngDataUrl(pngBase64: string): string {
  return `data:image/png;base64,${pngBase64}`
}

export interface ApngFrameLayerInput {
  readonly layerName: string
  readonly frameIndex: number
  readonly pngBase64: string
  readonly width: number
  readonly height: number
  readonly layerId: string
  readonly assetId: string
}

/** 新 image asset + 新 image layer（x=0,y=0、root 追加，一次 applyPatches = 一笔 History）。 */
export function createApngFrameLayerPatches(document: EditorDocument, input: ApngFrameLayerInput): readonly DocumentPatch[] {
  return [
    {
      op: 'add',
      path: ['assets', input.assetId],
      value: {
        id: input.assetId,
        kind: 'image',
        mimeType: 'image/png',
        source: { kind: 'data', data: framePngDataUrl(input.pngBase64) },
        width: input.width,
        height: input.height,
      },
    },
    {
      op: 'add',
      path: ['layers', input.layerId],
      value: {
        id: input.layerId,
        type: 'image',
        name: `${input.layerName} frame ${input.frameIndex + 1}`,
        parentId: null,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'source-over',
        size: { width: input.width, height: input.height },
        transform: {
          x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0,
          flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
        },
        assetId: input.assetId,
      },
    },
    { op: 'replace', path: ['rootLayerIds'], value: [...document.rootLayerIds, input.layerId] },
  ]
}

export function downloadPngBlob(blob: Blob, fileName: string): void {
  if (typeof document === 'undefined') return
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}
