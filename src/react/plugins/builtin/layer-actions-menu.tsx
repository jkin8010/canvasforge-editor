import { useCallback, useMemo, useState } from 'react'

import {
  createDeleteLayerPatches,
  createDuplicateLayerPatches,
  createGroupLayerPatches,
  createMaskGroupFromLayerPatches,
  createSelectionFromMask,
  createSelectionMaskPatches,
  combineSelection,
  createVectorMaskPatches,
  createRasterMaskFromLayerPatches,
  createUngroupLayerPatches,
  createRemoveRasterMaskPatches,
} from '../../../core/index.js'
import { createToggleClippingPatches, createUnclipPatches, resolveToggleClippingBase } from '../../clipping/clipping-patches.js'
import { useEditor } from '../../editor/editor-context.js'
import { selectionToolPresentation } from './selection-tool.js'
import type { EditorDocument, DocumentAsset } from '../../../core/index.js'
import type { LayerMask } from '../../../core/index.js'
import { ContextMenu, type ContextMenuItem } from '../../components/context-menu.js'
import { AssetResolver } from '../../../core/index.js'
import { createTrimLayerPatches } from '../../layers/trim-png-layer.js'
import { ensureBuiltinTextureAsset } from '../../texture/builtin-texture.js'
import { textureEntryGate, warpEntryGate } from '../../actions/layer-entry.js'
import { useI18n } from '../../../i18n/index.js'

/** 图层右键菜单的 i18n key（归属 Layers 面板命名空间）。 */
const MENU_KEY = 'panel.canvasforge.builtin.layers.actions'

/**
 * 图层右键菜单的可配置项。
 *
 * ## 为什么需要它
 *
 * 菜单原有 16 项且全部常驻：条件不满足时只置灰。对熟悉 Photoshop 的用户可接受，
 * 对普通用户则是主要困惑来源——满屏灰项让人以为功能坏了。
 *
 * Host 需要能**裁剪**（`actions` 白名单）并**按条件隐藏**（`visible`），
 * 而不只是置灰。默认值保持原行为（全部显示），所以既有使用方不受影响。
 */
export interface LayerActionsMenuConfig {
  /**
   * 白名单：只渲染列出的 action id，按传入顺序排列。
   *
   * 缺省渲染全部（保持向后兼容）。传入空数组则菜单为空。
   */
  readonly actions?: readonly string[]
  /**
   * 追加的可见性谓词：返回 `false` 时该项**不渲染**（而非置灰）。
   *
   * 在 `actions` 白名单之后应用；两者同时存在时取交集。
   */
  readonly visible?: (actionId: string, context: LayerActionsMenuContext) => boolean
}

/** 传给 `visible` 谓词的上下文，避免调用方自行推导状态。 */
export interface LayerActionsMenuContext {
  /** 选中的图层；未选中时为 `undefined`。 */
  readonly layer: import('../../../core/index.js').EditorLayer | undefined
  /** 是否存在像素选区。 */
  readonly hasSelection: boolean
  /** 选中图层是否为图片。 */
  readonly isImageLayer: boolean
  /** 选中图层的资产是否为 PNG。 */
  readonly isPngAsset: boolean
  /** 选中图层是否带遮罩。 */
  readonly hasMask: boolean
}

export function LayerActionsMenu({
  x,
  y,
  targetLayerId,
  onClose,
  onRequestTexture,
  config,
}: {
  x: number
  y: number
  targetLayerId?: string
  onClose(): void
  /** TEX-01：请求选择贴图纹理（菜单自身会被卸载，选择器由调用方渲染）。 */
  onRequestTexture?: () => void
  /** 可选：裁剪与条件隐藏（见 `LayerActionsMenuConfig`）。 */
  config?: LayerActionsMenuConfig
}): React.ReactNode {
  const { t } = useI18n()
  const editor = useEditor()
  const { document, getCurrentDocument, selection, setSelection, pixelSelection, setPixelSelection, selectionDraft, applyPatches, applyProcessorResult, processor, engine, channelPreview, setChannelPreview, clearChannelPreview, selectionCommands, setActiveTool, beginWarp, warpSession, beginTexture, textureSession } = useEditor()
  const [processing, setProcessing] = useState(false)
  const [closed, setClosed] = useState(false)
  const actionSelection = useMemo(() => {
    if (!targetLayerId || selection.includes(targetLayerId)) return selection
    return [targetLayerId]
  }, [selection, targetLayerId])
  const selectedLayer = actionSelection.length === 1 ? document.layers[actionSelection[0]!] : undefined
  /*
   * 入口判定每渲染算一次就够：warpEntryGate 会建一份完整的网格草稿，菜单里 disabled 与
   * title 各算一次就是两倍开销（而且两次结果必须一致，分开算反而给了漂移的机会）。
   */
  const warpEntry = selectedLayer?.type === 'image' ? warpEntryGate(editor, selectedLayer.id) : { enabled: false }
  const textureEntry = selectedLayer?.type === 'image' ? textureEntryGate(editor, selectedLayer.id) : { enabled: false }
  /**
   * 入口不可用时的提示：只有 'unsupported' 才是"构建不支持"，其余（锁定/SVG/缺尺寸）
   * 复用菜单层的同一套理由文案，别让右键菜单把责任推给构建。
   */
  const entryHint = (failure: string | undefined, unsupportedKey: string): string => {
    if (failure === undefined || failure === 'unsupported') return t(unsupportedKey)
    return t('editor.menu.reason.' + failure)
  }
  /** 当前图层能否作为剪贴蒙版（有没有可作底层的图层）。 */
  const clippingBase = selectedLayer
    ? resolveToggleClippingBase(document, selectedLayer.id)
    : { error: 'CLIPPING_LAYER_MISSING' as const }
  const vectorMaskPair = useMemo(() => {
    if (actionSelection.length !== 2) return undefined
    const layers = actionSelection.map((id) => document.layers[id]).filter(Boolean) as import('../../../core/index.js').EditorLayer[]
    if (layers.length !== 2 || layers[0]!.parentId !== layers[1]!.parentId) return undefined
    const parent = layers[0]!.parentId === null ? undefined : document.layers[layers[0]!.parentId]
    const siblings = layers[0]!.parentId === null
      ? document.rootLayerIds
      : parent?.type === 'group' ? parent.childIds : []
    const ordered = [...layers].sort((left, right) => siblings.indexOf(left.id) - siblings.indexOf(right.id))
    // Layers are presented top-to-bottom; the first eligible sibling is the
    // user-visible “top layer” and becomes the mask source.
    const source = ordered.find((layer) => layer.type === 'shape' || layer.type === 'text')
    const target = source ? layers.find((layer) => layer.id !== source.id) : undefined
    return source && target ? { source, target } : undefined
  }, [actionSelection, document])
  const rasterMaskPair = useMemo(() => {
    if (actionSelection.length !== 2) return undefined
    const layers = actionSelection.map((id) => document.layers[id]).filter(Boolean) as import('../../../core/index.js').EditorLayer[]
    if (layers.length !== 2 || layers[0]!.parentId !== layers[1]!.parentId) return undefined
    const parent = layers[0]!.parentId === null ? undefined : document.layers[layers[0]!.parentId]
    const siblings = layers[0]!.parentId === null ? document.rootLayerIds : parent?.type === 'group' ? parent.childIds : []
    const ordered = [...layers].sort((left, right) => siblings.indexOf(left.id) - siblings.indexOf(right.id))
    const source = ordered.find((layer) => layer.type === 'shape' || layer.type === 'text')
    const target = source ? layers.find((layer) => layer.id !== source.id && layer.type === 'image') : undefined
    return source && target ? { source, target } : undefined
  }, [actionSelection, document])

  const close = useCallback(() => {
    if (closed) return
    setClosed(true)
    onClose()
  }, [closed, onClose])

  const deleteLayers = useCallback(() => {
    const patches = createDeleteLayerPatches(document, actionSelection)
    if (patches.length > 0) void applyPatches(patches, 'Delete layer')
    setSelection([])
  }, [actionSelection, applyPatches, document, setSelection])

  const duplicateLayer = useCallback(() => {
    if (actionSelection.length !== 1) return
    const result = createDuplicateLayerPatches(document, actionSelection[0]!)
    if (result.patches.length === 0 || !result.duplicatedLayerId) return
    void applyPatches(result.patches, 'Duplicate layer').then(() => setSelection([result.duplicatedLayerId!]))
  }, [actionSelection, applyPatches, document, setSelection])

  const groupLayers = useCallback(() => {
    const result = createGroupLayerPatches(document, actionSelection)
    if (result.patches.length === 0 || !result.groupId) return
    void applyPatches(result.patches, 'Group layers').then(() => setSelection([result.groupId!]))
  }, [actionSelection, applyPatches, document, setSelection])

  const ungroupLayer = useCallback(() => {
    if (!selectedLayer || selectedLayer.type !== 'group') return
    const children = [...selectedLayer.childIds]
    const patches = createUngroupLayerPatches(document, selectedLayer.id)
    if (patches.length > 0) void applyPatches(patches, 'Ungroup layers').then(() => setSelection(children))
  }, [applyPatches, document, selectedLayer, setSelection])

  const useTopLayerAsMask = useCallback(() => {
    if (!vectorMaskPair) return
    const patches = createVectorMaskPatches(document, vectorMaskPair.target.id, vectorMaskPair.source.id)
    if (patches.length > 0) void applyPatches(patches, 'Use layer as mask').then(() => setSelection([vectorMaskPair.target.id]))
  }, [applyPatches, document, setSelection, vectorMaskPair])

  const convertLayerToRasterMask = useCallback(() => {
    if (!rasterMaskPair) return
    const result = createRasterMaskFromLayerPatches(document, rasterMaskPair.target.id, rasterMaskPair.source.id)
    if (result.patches.length > 0) void applyPatches(result.patches, 'Convert layer to raster mask').then(() => setSelection([rasterMaskPair.target.id]))
  }, [applyPatches, document, rasterMaskPair, setSelection])

  const createMaskGroup = useCallback(() => {
    if (!selectedLayer) return
    const result = createMaskGroupFromLayerPatches(document, selectedLayer.id)
    if (result.patches.length > 0) void applyPatches(result.patches, 'Create mask group').then(() => {
      if (result.groupId) setSelection([result.groupId])
    })
  }, [applyPatches, document, selectedLayer, setSelection])

  const processImage = useCallback(async (operation: 'rasterize' | 'grayscale' | 'mask' | 'preview-channel-red' | 'preview-channel-green' | 'preview-channel-blue' | 'preview-channel-alpha' | 'apply-channel-red' | 'apply-channel-green' | 'apply-channel-blue' | 'apply-channel-alpha') => {
    if (!processor || !selectedLayer || selectedLayer.type !== 'image' || processing) return
    const asset = document.assets[selectedLayer.assetId]
    const maskAsset = selectedLayer.mask?.assetId ? document.assets[selectedLayer.mask.assetId] : undefined
    if (!asset || (operation === 'mask' && (selectedLayer.mask?.enabled === false || !maskAsset))) return
    setProcessing(true)
    try {
      await processor.initialize()
      const resolved = await new AssetResolver().resolve(asset)
      const source = {
        assetId: asset.id,
        blob: resolved.blob,
        width: asset.width ?? selectedLayer.size.width,
        height: asset.height ?? selectedLayer.size.height,
        mimeType: asset.mimeType,
      }
      const result = operation === 'rasterize'
        ? await processor.rasterize({ source })
        : operation === 'mask'
          ? await processor.applyMask({
              source,
              mask: {
                assetId: maskAsset!.id,
                blob: (await new AssetResolver().resolve(maskAsset!)).blob,
                width: maskAsset!.width ?? source.width,
                height: maskAsset!.height ?? source.height,
                mimeType: maskAsset!.mimeType,
              },
              mode: 'alpha',
              inverted: selectedLayer.mask!.inverted,
            })
        : operation === 'grayscale'
          ? await processor.applyFilter({ source, filter: 'grayscale' })
          : await processor.previewChannel({ source, channel: operation.slice(operation.indexOf('channel-') + 'channel-'.length) as 'red' | 'green' | 'blue' | 'alpha' })
      assertLayerActionTarget(getCurrentDocument(), document.id, selectedLayer.id, asset, operation === 'mask' ? maskAsset : undefined, operation === 'mask' ? selectedLayer.mask : undefined)
      if (operation.startsWith('preview-channel-')) {
        setChannelPreview(selectedLayer.id, [operation.slice('preview-channel-'.length) as 'red' | 'green' | 'blue' | 'alpha'], result, {
          documentId: document.id,
          sourceAsset: asset,
        })
      } else {
        await applyProcessorResult(
          selectedLayer.id,
          result,
          operation === 'rasterize' ? 'Rasterize image' : operation === 'mask' ? 'Rasterize mask' : operation.startsWith('apply-channel-') ? `${operation.slice('apply-channel-'.length)} channel` : 'Grayscale image',
          operation === 'mask' ? { clearLayerMask: true } : undefined,
          {
            documentId: document.id,
            sourceAsset: asset,
            ...(operation === 'mask' && maskAsset && selectedLayer.mask ? { maskAsset, maskState: selectedLayer.mask } : {}),
          },
        )
      }
    } finally {
      setProcessing(false)
    }
  }, [applyProcessorResult, document.assets, document.id, getCurrentDocument, processor, selectedLayer, processing, setChannelPreview])

  const createTestSelection = useCallback(async (
    operation: 'replace' | 'add' | 'subtract' | 'intersect',
    attachMask = false,
  ) => {
    if (!selectedLayer || selectedLayer.type !== 'image') return
    const sourceAsset = document.assets[selectedLayer.assetId]
    if (!sourceAsset) return
    const assetId = `${selectedLayer.id}:playground-selection`
    const width = sourceAsset.width ?? selectedLayer.size.width
    const height = sourceAsset.height ?? selectedLayer.size.height
    const incoming = {
      sourceLayerId: selectedLayer.id,
      sourceRevision: sourceAsset.checksum,
      definition: { kind: 'raster' as const, assetId, width, height },
    }
    const hasSelectionAsset = Boolean(document.assets[assetId])
    if (!hasSelectionAsset) {
      await applyPatches([{
        op: 'add',
        path: ['assets', assetId],
        value: {
          ...sourceAsset,
          id: assetId,
          source: { kind: 'data' as const, data: createTestMaskDataUrl(width, height) },
          mimeType: 'image/svg+xml',
        },
      }], 'Create test selection asset')
    }
    setPixelSelection(combineSelection(pixelSelection, incoming, operation))
    if (attachMask && operation === 'replace' && !selectedLayer.mask) {
      const documentWithSelectionAsset = hasSelectionAsset
        ? document
        : {
            ...document,
            assets: {
              ...document.assets,
              [assetId]: {
                ...sourceAsset,
                id: assetId,
                source: { kind: 'data' as const, data: createTestMaskDataUrl(width, height) },
                mimeType: 'image/svg+xml',
              },
            },
          }
      const result = createSelectionMaskPatches(documentWithSelectionAsset, selectedLayer.id, incoming, { origin: 'human' })
      if (result.patches.length > 0) await applyPatches(result.patches, 'Create test selection mask')
    }
  }, [applyPatches, document, pixelSelection, selectedLayer, setPixelSelection])

  // FIX-CONTEXT-MENU：右键菜单与 Masks 面板走同一命令路径（预览 draft ⇒ 画布出现覆盖层，
  // Confirm 才入历史）。旧实现只 setPixelSelection（已确认选区），没有 draft，看起来"无效果"。
  const selectionToMask = useCallback(() => {
    if (!selectedLayer) return
    setActiveTool(selectionToolPresentation.toolId)
    void selectionCommands.selectionToMask(selectedLayer.mask ? 'replace' : 'new')
  }, [selectedLayer, selectionCommands, setActiveTool])

  const maskToSelection = useCallback(() => {
    if (!selectedLayer?.mask) return
    setActiveTool(selectionToolPresentation.toolId)
    void selectionCommands.maskToSelection()
  }, [selectedLayer, selectionCommands, setActiveTool])

  const channelLabel = (channel: 'red' | 'green' | 'blue' | 'alpha'): string => channel[0]!.toUpperCase() + channel.slice(1)

  const trimTransparent = useCallback(async () => {
    if (!selectedLayer || selectedLayer.type !== 'image') return
    if (selectedLayer.mask) return
    if (!processor?.trimPng || !processor.capabilities.has('png-trim') || processing) return
    setProcessing(true)
    try {
      const asset = document.assets[selectedLayer.assetId]
      if (!asset) {
        showTrimNotice(t(`${MENU_KEY}.trimFailed`), 'error')
        return
      }
      const resolved = await new AssetResolver().resolve(asset)
      if (!resolved.blob) {
        showTrimNotice(t(`${MENU_KEY}.trimFailed`), 'error')
        return
      }
      const result = await processor.trimPng({
        source: {
          blob: resolved.blob,
          width: asset.width ?? selectedLayer.size.width,
          height: asset.height ?? selectedLayer.size.height,
          mimeType: asset.mimeType,
        },
        threshold: 1,
        padding: 0,
      })
      const metadata = result.metadata as {
        bounds?: { x: number; y: number; width: number; height: number }
        original?: { width: number; height: number }
        empty?: boolean
      } | undefined
      if (!metadata?.bounds || !metadata.original) {
        showTrimNotice(t(`${MENU_KEY}.trimFailed`), 'error')
        return
      }
      if (metadata.empty === true) {
        showTrimNotice(t(`${MENU_KEY}.trimEmpty`), 'info')
        return
      }
      const dataUrl = await blobToDataUrl(result.blob)
      const current = getCurrentDocument()
      const fresh = current.layers[selectedLayer.id]
      if (!fresh || fresh.type !== 'image' || fresh.assetId !== asset.id || fresh.mask) {
        showTrimNotice(t(`${MENU_KEY}.trimStale`), 'info')
        return
      }
      const trimmed = createTrimLayerPatches(current, selectedLayer.id, {
        bounds: metadata.bounds,
        original: metadata.original,
        empty: false,
        asset: {
          dataUrl,
          width: metadata.bounds.width,
          height: metadata.bounds.height,
          mimeType: 'image/png',
        },
      }, `${selectedLayer.id}:trim:${Date.now()}`)
      if (!trimmed.applied) {
        showTrimNotice(t(trimmed.reason === 'in-place' ? `${MENU_KEY}.trimInPlace` : `${MENU_KEY}.trimFailed`), trimmed.reason === 'in-place' ? 'info' : 'error')
        return
      }
      await applyPatches(trimmed.patches, 'Trim transparent')
      showTrimNotice(t(`${MENU_KEY}.trimApplied`), 'ok')
    } catch {
      showTrimNotice(t(`${MENU_KEY}.trimFailed`), 'error')
    } finally {
      setProcessing(false)
    }
  }, [applyPatches, document, getCurrentDocument, processing, processor, selectedLayer, t])

  const items: ContextMenuItem[] = [
    { id: 'delete', label: t(`${MENU_KEY}.delete`), disabled: actionSelection.length === 0, onSelect: deleteLayers },
    { id: 'duplicate', label: t(`${MENU_KEY}.duplicate`), disabled: actionSelection.length !== 1, onSelect: duplicateLayer },
    { id: 'group', label: t(`${MENU_KEY}.group`), disabled: actionSelection.length === 0, onSelect: groupLayers },
    { id: 'ungroup', label: t(`${MENU_KEY}.ungroup`), disabled: selectedLayer?.type !== 'group', onSelect: ungroupLayer },
    {
      id: 'vector-mask',
      label: t(`${MENU_KEY}.vectorMask`),
      disabled: !vectorMaskPair || Boolean(vectorMaskPair.target.mask),
      onSelect: useTopLayerAsMask,
    },
    {
      id: 'raster-mask-from-layer',
      label: t(`${MENU_KEY}.rasterMaskFromLayer`),
      disabled: !rasterMaskPair || Boolean(rasterMaskPair.target.mask),
      onSelect: convertLayerToRasterMask,
    },
    {
      id: 'mask-group',
      label: t(`${MENU_KEY}.maskGroup`),
      disabled: selectedLayer?.type !== 'image' || !selectedLayer.mask,
      onSelect: createMaskGroup,
    },
    ...(selectedLayer?.type === 'image' ? [{
      // WARP-02：进入局部网格变形。只建草稿，不写文档；应用时才产生一笔 History。
      id: 'local-warp',
      label: t(`${MENU_KEY}.localWarp`),
      dataAction: 'local-warp',
      /*
       * 门禁与 builtin.ts 的 layer.warp.begin、以及 beginWarp() 本身同源（warpEntryGate）：
       * 三处各写一份的话，"右键菜单能点、Application Menu 灰着"这种分叉迟早会出现。
       * processing 是右键菜单自己的并发保护（有任务在跑时不许开新草稿），不在 gate 里。
       */
      disabled: !warpEntry.enabled || processing || warpSession.status === 'editing' || warpSession.status === 'applying',
      title: !warpEntry.enabled ? entryHint(warpEntry.failure, `${MENU_KEY}.localWarpUnavailableHint`) : t(`${MENU_KEY}.localWarpHint`),
      onSelect: () => {
        if (beginWarp()) {
          setClosed(true)
          onClose()
        }
      },
    }, {
      // TEX-01：进入对象贴图。纹理来自 Playground 内置资产（产品宿主改为素材库）。
      id: 'apply-texture',
      label: t(`${MENU_KEY}.applyTexture`),
      dataAction: 'apply-texture',
      disabled: !textureEntry.enabled || processing || textureSession.status === 'editing' || textureSession.status === 'applying',
      /*
       * 贴图失败以前复用"不支持局部网格变形"的提示：缺 texture-composite 时用户被指去查错的能力。
       * 现在按 gate 给出的 failure 说真实原因，只有 'unsupported' 才归咎于构建。
       */
      title: !textureEntry.enabled ? entryHint(textureEntry.failure, `${MENU_KEY}.applyTextureUnavailableHint`) : t(`${MENU_KEY}.applyTextureHint`),
      onSelect: () => {
        // TEX-01：先让用户选纹理（文档资产或本地导入），再开会话。
        setClosed(true)
        onClose()
        onRequestTexture?.()
      },
    }, {
      id: 'trim-transparent',
      label: t(processing ? `${MENU_KEY}.processing` : `${MENU_KEY}.trimTransparent`),
      dataAction: 'trim-transparent',
      disabled: Boolean(selectedLayer.mask) || !processor?.trimPng || !processor.capabilities.has('png-trim') || processing,
      title: selectedLayer.mask
        ? t(`${MENU_KEY}.trimMaskedHint`)
        : !processor?.trimPng || !processor.capabilities.has('png-trim')
          ? t(`${MENU_KEY}.trimUnavailableHint`)
          : t(`${MENU_KEY}.trimHint`),
      onSelect: () => { void trimTransparent() },
    }] : []),
    {
      id: 'rasterize',
      label: t(processing ? `${MENU_KEY}.rasterizeBusy` : `${MENU_KEY}.rasterize`),
      disabled: !processor || selectedLayer?.type !== 'image' || processing,
      onSelect: () => {
        void processImage('rasterize').catch(() => {
          // The processor owns the structured error; the menu must not create
          // an uncaught promise when a WASM capability is unavailable.
        })
      },
    },
    {
      id: 'grayscale',
      label: t(processing ? `${MENU_KEY}.processing` : `${MENU_KEY}.grayscale`),
      disabled: !processor || selectedLayer?.type !== 'image' || processing,
      onSelect: () => {
        void processImage('grayscale').catch(() => {
          // Keep processor failures inside the editor interaction boundary.
          // The context menu intentionally remains open/closed independently
          // from the processor lifecycle.
        })
      },
    },
    ...(['red', 'green', 'blue', 'alpha'] as const).map((channel) => ({
      id: `preview-channel-${channel}`,
      label: t(processing ? `${MENU_KEY}.processing` : `${MENU_KEY}.previewChannel`, { channel: channelLabel(channel) }),
      disabled: !processor || selectedLayer?.type !== 'image' || processing,
      onSelect: () => { void processImage(`preview-channel-${channel}`).catch(() => {}) },
    })),
    ...(['red', 'green', 'blue', 'alpha'] as const).map((channel) => ({
      id: `apply-channel-${channel}`,
      label: t(processing ? `${MENU_KEY}.processing` : `${MENU_KEY}.applyChannel`, { channel: channelLabel(channel) }),
      disabled: !processor || selectedLayer?.type !== 'image' || processing,
      onSelect: () => { void processImage(`apply-channel-${channel}`).catch(() => {}) },
    })),
    {
      id: 'clear-channel-preview',
      label: t(`${MENU_KEY}.clearChannelPreview`),
      disabled: !channelPreview || channelPreview.layerId !== selectedLayer?.id,
      onSelect: clearChannelPreview,
    },
    {
      /*
       * 剪贴蒙版。
       *
       * 从蒙版面板搬过来的：它作用于"图层与图层"的关系，不是遮罩的一种。
       * 放在图层右键里，与其它图层级操作（重命名、编组）在同一处。
       * 沿用原面板的可用性判断——没有可作底层的图层时置灰并给出原因。
       */
      id: 'clipping',
      dataAction: 'clipping',
      label: selectedLayer?.clipping?.enabled
        ? t(`${MENU_KEY}.clippingDisable`)
        : t(`${MENU_KEY}.clippingEnable`),
      disabled: !selectedLayer || (!selectedLayer.clipping?.enabled && !clippingBase.baseLayerId),
      onSelect: () => {
        if (!selectedLayer) return
        if (selectedLayer.clipping?.enabled) {
          const patches = createUnclipPatches(document, selectedLayer.id)
          if (patches.length > 0) void applyPatches(patches, t(`${MENU_KEY}.clippingDisable`))
          return
        }
        const result = createToggleClippingPatches(document, selectedLayer.id)
        if (result.error) return
        void applyPatches(result.patches, t(`${MENU_KEY}.clippingEnable`))
      },
    },
    {
      /*
       * 清除蒙版。
       *
       * 蒙版建起来容易、拆掉却没有入口——用户加错了只能撤销或删图层重来。
       * 只在图层确实带蒙版时出现（不满足即隐藏，而不是置灰）。
       */
      id: 'clear-mask',
      label: t(`${MENU_KEY}.clearMask`),
      disabled: !selectedLayer?.mask,
      onSelect: () => {
        if (!selectedLayer) return
        const patches = createRemoveRasterMaskPatches(document, selectedLayer.id)
        if (patches.length > 0) void applyPatches(patches, t(`${MENU_KEY}.clearMask`))
      },
    },
    {
      id: 'rasterize-mask',
      label: t(processing ? `${MENU_KEY}.rasterizeBusy` : `${MENU_KEY}.rasterizeMask`),
      disabled: !processor || selectedLayer?.type !== 'image' || !selectedLayer.mask?.assetId || selectedLayer.mask.enabled === false || processing,
      onSelect: () => {
        void processImage('mask').catch(() => {
          // Keep processor failures inside the editor interaction boundary.
        })
      },
    },
    { id: 'test-selection-mask', label: t(`${MENU_KEY}.testSelectionMask`), disabled: selectedLayer?.type !== 'image' || Boolean(selectedLayer.mask), onSelect: () => { void createTestSelection('replace', true) } },
    { id: 'test-selection', label: t(`${MENU_KEY}.testSelection`), disabled: selectedLayer?.type !== 'image', onSelect: () => { void createTestSelection('replace') } },
    { id: 'selection-add', label: t(`${MENU_KEY}.selectionAdd`), disabled: !pixelSelection || selectedLayer?.type !== 'image', onSelect: () => { void createTestSelection('add') } },
    { id: 'selection-subtract', label: t(`${MENU_KEY}.selectionSubtract`), disabled: !pixelSelection || selectedLayer?.type !== 'image', onSelect: () => { void createTestSelection('subtract') } },
    { id: 'selection-intersect', label: t(`${MENU_KEY}.selectionIntersect`), disabled: !pixelSelection || selectedLayer?.type !== 'image', onSelect: () => { void createTestSelection('intersect') } },
    { id: 'selection-to-mask', label: t(`${MENU_KEY}.selectionToMask`), disabled: !pixelSelection || !selectedLayer || Boolean(selectedLayer.mask), onSelect: selectionToMask },
    { id: 'mask-to-selection', label: t(`${MENU_KEY}.maskToSelection`), disabled: !selectedLayer?.mask, onSelect: maskToSelection },
    /*
     * 取消选区：右键点在选区上时的常规出口。
     *
     * 没有选区就没得取消——按既有规则隐藏而不是置灰。
     */
    { id: 'deselect-selection', label: t(`${MENU_KEY}.deselectSelection`), disabled: !pixelSelection && !selectionDraft?.coverage, onSelect: () => selectionCommands.deselect() },
  ]

  if (closed) return null

  // 白名单 + 可见性谓词：两者取交集，且都只影响**是否渲染**，不改变置灰语义。
  const visibleItems = applyMenuConfig(items, config, {
    layer: selectedLayer,
    hasSelection: Boolean(pixelSelection) || Boolean(selectionDraft?.coverage),
    isImageLayer: selectedLayer?.type === 'image',
    isPngAsset: isPngLayer(selectedLayer, document),
    hasMask: Boolean(selectedLayer?.mask),
  })

  // 全部被隐藏时不渲染空菜单——没有内容的浮层比不弹更让人困惑。
  if (visibleItems.length === 0) return null
  return <ContextMenu x={x} y={y} items={visibleItems} onClose={close} />
}

function assertLayerActionTarget(
  document: EditorDocument,
  documentId: string,
  layerId: string,
  sourceAsset: DocumentAsset,
  maskAsset?: DocumentAsset,
  maskState?: LayerMask,
): void {
  const layer = document.id === documentId ? document.layers[layerId] : undefined
  if (
    layer?.type !== 'image'
    || layer.locked
    || layer.assetId !== sourceAsset.id
    || document.assets[sourceAsset.id] !== sourceAsset
    || (maskAsset && (layer.mask?.assetId !== maskAsset.id || document.assets[maskAsset.id] !== maskAsset))
    || (maskState && layer.mask !== maskState)
  ) {
    throw new Error('Image or Mask target changed while processing; result was discarded')
  }
}

function createTestMaskDataUrl(width: number, height: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width / 2}" height="${height}" fill="white"/><rect x="${width / 2}" width="${width / 2}" height="${height}" fill="black"/></svg>`
  return `data:image/svg+xml;base64,${btoa(svg)}`
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return `data:${blob.type || 'image/png'};base64,${btoa(binary)}`
}

function showTrimNotice(message: string, status: 'ok' | 'info' | 'error'): void {
  if (typeof document === 'undefined') return
  document.getElementById('canvasforge-layer-trim-notice')?.remove()
  const element = document.createElement('div')
  element.id = 'canvasforge-layer-trim-notice'
  element.className = 'canvasforge-layer-trim-notice'
  element.setAttribute('role', 'status')
  element.setAttribute('data-canvasforge-layer-trim-notice', status)
  element.textContent = message
  document.body.appendChild(element)
  window.setTimeout(() => element.remove(), 2600)
}

/**
 * 按配置过滤菜单项。
 *
 * 省略 `config` 时原样返回（保持既有行为）；
 * 提供 `actions` 时按该顺序输出（白名单即顺序）；
 * `visible` 在最后应用。
 */
export function applyMenuConfig(
  items: readonly ContextMenuItem[],
  config: LayerActionsMenuConfig | undefined,
  context: LayerActionsMenuContext,
): ContextMenuItem[] {
  if (!config) return [...items]
  let result = [...items]
  if (config.actions) {
    // 白名单即顺序：调用方列出什么顺序，菜单就是什么顺序。
    const byId = new Map(result.map((item) => [item.id, item]))
    result = config.actions
      .map((id) => byId.get(id))
      .filter((item): item is ContextMenuItem => item !== undefined)
  }
  if (config.visible) {
    result = result.filter((item) => config.visible!(item.id, context))
  }
  return result
}

/** 图层资产是否为 PNG（用于"透明边界裁剪"的条件显示）。 */
function isPngLayer(
  layer: import('../../../core/index.js').EditorLayer | undefined,
  document: import('../../../core/index.js').EditorDocument,
): boolean {
  if (!layer || layer.type !== 'image') return false
  const assetId = (layer as { assetId?: string }).assetId
  if (!assetId) return false
  const asset = document.assets[assetId]
  return asset?.mimeType === 'image/png'
}
