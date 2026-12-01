import { useMemo } from 'react'

import { AssetResolver } from '../../core/assets/asset-resolver.js'
import type { EditorDocument, EditorLayer, LayerMask } from '../../core/index.js'
import type { DocumentPatch } from '../../engine/types.js'
import type { ImageProcessor, ProcessorSource } from '../../processor/index.js'
import { documentToLayerFor } from '../warp/layer-coordinates.js'
import { MagicBrushBar } from '../plugins/builtin/magic-brush-bar.js'
import { EDGE_REFINE_TOOL_ID, MAGIC_BRUSH_TOOL_ID } from '../plugins/builtin/magic-brush-tool.js'

/**
 * 主画布上的魔法笔刷 / 边缘精修。
 *
 * 遮罩编辑器里这两个工具早已可用，主编辑器工具栏里却只有名字——选中它们和指针
 * 没有区别，因为涂抹层只在遮罩编辑器窗口里挂载。这里在主画布补上同一套涂抹层。
 *
 * 与遮罩编辑器的区别只在**写回目标**：那里写子文档的临时蒙版，这里直接改当前图层的
 * 蒙版资产（一笔可撤销的 patch）。
 */
export interface MainMaskBrushOverlayProps {
  readonly document: EditorDocument
  readonly layerId: string | null
  readonly activeToolId: string | null
  readonly processor: ImageProcessor | null
  readonly applyPatches: (patches: readonly DocumentPatch[], label: string) => Promise<unknown>
}

async function resolveAssetSource(document: EditorDocument, assetId: string | undefined): Promise<ProcessorSource | undefined> {
  const asset = assetId ? document.assets[assetId] : undefined
  if (!asset) return undefined
  try {
    const resolved = await new AssetResolver().resolve(asset)
    return {
      assetId: asset.id,
      blob: resolved.blob,
      width: asset.width ?? 1,
      height: asset.height ?? 1,
      mimeType: asset.mimeType,
    }
  } catch {
    return undefined
  }
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('read failed'))
    reader.readAsDataURL(blob)
  })
}

export function MainMaskBrushOverlay({ document, layerId, activeToolId, processor, applyPatches }: MainMaskBrushOverlayProps): React.ReactNode {
  const layer = layerId ? document.layers[layerId] : undefined
  const imageLayer = layer?.type === 'image' ? (layer as Extract<EditorLayer, { type: 'image' }>) : undefined
  const isBrushTool = activeToolId === MAGIC_BRUSH_TOOL_ID || activeToolId === EDGE_REFINE_TOOL_ID
  /*
   * 会话修订：蒙版一变就让在途的求解结果作废。
   *
   * MaskRevision 只有字符串 id，这里用它的长度无关的稳定哈希转成数字——
   * 保存点只要求"变了以后不再相等"，不要求单调。
   */
  const maskRevisionId = imageLayer?.mask?.revision?.id ?? ''
  const sessionRevision = useMemo(() => {
    let hash = 0
    for (let index = 0; index < maskRevisionId.length; index += 1) {
      hash = (hash * 31 + maskRevisionId.charCodeAt(index)) | 0
    }
    return Math.abs(hash)
  }, [maskRevisionId])

  if (!isBrushTool || !imageLayer) return null

  /*
   * 文档坐标 → 蒙版像素坐标。
   *
   * 两步：先用图层变换把文档点落到图层局部空间（含位移/缩放/旋转），
   * 再按"资产像素 / 图层尺寸"的比例换到蒙版自身的像素空间。
   * 少了这一步，笔迹以画布原点为原点，而蒙版以图层左上角为原点——整体偏移。
   */
  const toLayer = documentToLayerFor(document, imageLayer.id)
  const asset = document.assets[imageLayer.mask?.assetId ?? ''] ?? document.assets[imageLayer.assetId]
  const scaleX = asset?.width ? asset.width / imageLayer.size.width : 1
  const scaleY = asset?.height ? asset.height / imageLayer.size.height : 1
  const mapStrokePoint = (point: { x: number; y: number }): { x: number; y: number } => {
    const local = toLayer(point)
    return { x: local.x * scaleX, y: local.y * scaleY }
  }

  return (
    <MagicBrushBar
      key={`${imageLayer.id}:${activeToolId}`}
      hideControls
      clearAfterApply
      mapStrokePoint={mapStrokePoint}
      processor={processor ?? undefined}
      documentId={document.id}
      layerId={imageLayer.id}
      sessionRevision={sessionRevision}
      getSource={async () => await resolveAssetSource(document, imageLayer.assetId)}
      getMaskSource={async () => await resolveAssetSource(document, imageLayer.mask?.assetId)}
      applyMaskResult={async (dataUrl: string, width: number, height: number, shouldApply: () => boolean) => {
        if (!shouldApply()) return false
        const assetId = `${imageLayer.id}:mask-brush:${Date.now()}`
        const previous: LayerMask | undefined = imageLayer.mask
        await applyPatches([
          {
            op: 'add',
            path: ['assets', assetId],
            value: {
              id: assetId,
              kind: 'image',
              mimeType: 'image/png',
              source: { kind: 'data', data: dataUrl },
              width,
              height,
            },
          },
          {
            op: 'replace',
            path: ['layers', imageLayer.id, 'mask'],
            value: {
              ...(previous ?? { id: `${imageLayer.id}:mask`, enabled: true, inverted: false, mode: 'luminance' as const }),
              assetId,
              revision: {
                id: assetId,
                origin: previous?.revision?.origin ?? 'manual',
                sourceRevision: previous?.revision?.sourceRevision ?? (previous?.assetId ?? ''),
              },
            },
          },
        ], 'Mask brush')
        return true
      }}
    />
  )
}
