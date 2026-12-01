import { useCallback, useEffect } from 'react'

import { AssetResolver } from '../../core/assets/asset-resolver.js'
import type { SelectionRaster } from '../../core/selection/index.js'
import type { ProcessorSource } from '../../processor/index.js'
import { useEditor } from '../editor/editor-context.js'
import { MagicBrushBar } from '../plugins/builtin/magic-brush-bar.js'
import { createCoverageFromPixels, decodeSelectionPixels } from './selection-coverage-source.js'
import { resampleDocumentCoverageToLayerSpace } from './selection-mask-confirm.js'
import { resampleLayerCoverageToDocumentSpace } from './selection-document-space.js'
import { isSelectionRefineSessionCurrent, type SelectionRefineSession } from './selection-refine-session.js'

/** SELECTION-REFINE-01：Selection 阶段的临时 Refine Edge 覆盖层（不写 Mask/文档）。 */
export function SelectionRefineOverlay({ session }: { readonly session: SelectionRefineSession }): React.ReactNode {
  const editor = useEditor()
  const document = editor.document
  const layer = document.layers[session.layerId]
  const current = isSelectionRefineSessionCurrent(session, {
    token: editor.selectionRefineSession?.token ?? -1,
    documentId: document.id,
    layerId: session.layerId,
    sourceAssetId: layer?.type === 'image' ? layer.assetId : '',
    sourceRevision: document.assets[layer?.type === 'image' ? layer.assetId : '']?.checksum ?? '',
  })

  useEffect(() => {
    if (!current) editor.closeSelectionRefine()
  }, [current, editor])

  const getSource = useCallback(async (): Promise<ProcessorSource | undefined> => {
    if (layer?.type !== 'image') return undefined
    const asset = document.assets[layer.assetId]
    if (!asset) return undefined
    try {
      const resolved = await new AssetResolver().resolve(asset)
      return {
        assetId: asset.id,
        blob: resolved.blob,
        width: asset.width ?? layer.size.width,
        height: asset.height ?? layer.size.height,
        mimeType: asset.mimeType,
      }
    } catch {
      return undefined
    }
  }, [document.assets, layer])

  const getMaskSource = useCallback(async (): Promise<ProcessorSource | undefined> => {
    if (layer?.type !== 'image') return undefined
    const asset = document.assets[layer.assetId]
    if (!asset?.width || !asset?.height) return undefined
    const layerCoverage = resampleDocumentCoverageToLayerSpace({
      document,
      layerId: layer.id,
      assetId: asset.id,
      coverage: session.baseCoverage,
    })
    if (!layerCoverage) return undefined
    const canvas = globalThis.document.createElement('canvas')
    canvas.width = layerCoverage.width
    canvas.height = layerCoverage.height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return undefined
    const image = context.createImageData(layerCoverage.width, layerCoverage.height)
    for (let index = 0; index < layerCoverage.coverage.length; index += 1) {
      const value = layerCoverage.coverage[index]!
      image.data[index * 4] = value
      image.data[index * 4 + 1] = value
      image.data[index * 4 + 2] = value
      image.data[index * 4 + 3] = 255
    }
    context.putImageData(image, 0, 0)
    const blob = await new Promise<Blob | undefined>((resolve) => canvas.toBlob((value) => resolve(value ?? undefined), 'image/png'))
    return blob ? { blob, width: layerCoverage.width, height: layerCoverage.height, mimeType: 'image/png' } : undefined
  }, [document, layer, session.baseCoverage])

  const applyMaskResult = useCallback(async (
    dataUrl: string,
    _width: number,
    _height: number,
    shouldApply: () => boolean,
  ): Promise<boolean> => {
    if (layer?.type !== 'image' || !shouldApply()) return false
    const response = await fetch(dataUrl)
    if (!response.ok) return false
    const pixels = await decodeSelectionPixels(await response.blob())
    const layerCoverage = createCoverageFromPixels(pixels, { mode: 'luminance' })
    if (!editor.selectionRefineSession || editor.selectionRefineSession.token !== session.token) return false
    const currentDocument = editor.getCurrentDocument()
    const currentLayer = currentDocument.layers[session.layerId]
    const currentAsset = currentLayer?.type === 'image' ? currentDocument.assets[currentLayer.assetId] : undefined
    if (
      currentLayer?.type !== 'image'
      || currentLayer.assetId !== session.sourceAssetId
      || currentDocument.id !== session.documentId
      || (currentAsset?.checksum ?? '') !== session.sourceRevision
    ) return false
    const documentCoverage = resampleLayerCoverageToDocumentSpace({
      document: currentDocument,
      layerId: currentLayer.id,
      assetId: currentLayer.assetId,
      coverage: layerCoverage,
    })
    if (!documentCoverage) return false
    return await editor.applySelectionCoverage(documentCoverage as SelectionRaster, 'Refine selection edge')
  }, [editor, layer, session])

  if (!current || layer?.type !== 'image') return null
  return (
    <div className="canvasforge-selection-refine-overlay" data-canvasforge-region="selection-refine-overlay">
      <MagicBrushBar
        processor={editor.processor ?? undefined}
        documentId={document.id}
        layerId={layer.id}
        sessionRevision={session.token}
        decontaminateCapable={false}
        forceEdgeMode
        initialMode="edge"
        initialActive
        getSource={getSource}
        getMaskSource={getMaskSource}
        applyMaskResult={applyMaskResult}
        onClose={() => editor.closeSelectionRefine()}
      />
    </div>
  )
}
