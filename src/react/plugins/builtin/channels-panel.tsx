import { useCallback, useEffect, useMemo, useState, type ComponentType } from 'react'
import { resolveDocumentAssetUrl } from '../../../core/assets/local-assets.js'
import { AssetResolver, createAttachRasterMaskPatches } from '../../../core/index.js'
import { createProcessorAssetPatches, createProcessorDocumentAsset } from '../../../processor/index.js'
import type { AssetResult, ImageChannel, MaskCombineOperation } from '../../../processor/index.js'
import type { PanelDefinition, PanelProps, ReactEditorPlugin } from '../types.js'
import { useEditor } from '../../editor/editor-context.js'
import { useI18n } from '../../../i18n/index.js'
import { ProcessorBoundaryError } from '../../../processor/error-codes.js'
import { ProcessorErrorNotice, processorErrorNotice, withPanelMessage, type ProcessorErrorNoticeState } from '../../components/processor-error-notice.js'

const PANEL_ID = 'canvasforge.builtin.channels'
const CHANNELS: readonly ImageChannel[] = ['red', 'green', 'blue', 'alpha']

/** 掩码集合运算（MASK-03）：与 `mask-combine` 的 operation 一一对应（label 从 i18n 取）。 */
const COMBINE_OPERATIONS: readonly MaskCombineOperation[] = ['replace', 'intersect', 'union', 'subtract']

/** 集合运算的 i18n key（`MaskCombineOperation` → `panel.canvasforge.builtin.channels.operations.*`）。 */
const COMBINE_OPERATION_KEYS: Readonly<Record<MaskCombineOperation, string>> = {
  replace: 'panel.canvasforge.builtin.channels.operations.replace',
  intersect: 'panel.canvasforge.builtin.channels.operations.intersect',
  union: 'panel.canvasforge.builtin.channels.operations.union',
  subtract: 'panel.canvasforge.builtin.channels.operations.subtract',
}

function ChannelsPanel(_: PanelProps): React.ReactNode {
  const { t } = useI18n()
  const { document, getCurrentDocument, selection, processor, channelPreview, setChannelPreview, clearChannelPreview, applyProcessorResult, applyPatches } = useEditor()
  const [selectedChannels, setSelectedChannels] = useState<readonly ImageChannel[]>([])
  const [processing, setProcessing] = useState(false)
  const [maskProcessing, setMaskProcessing] = useState(false)
  const [combineOperation, setCombineOperation] = useState<MaskCombineOperation>('replace')
  const [processorError, setProcessorError] = useState<ProcessorErrorNoticeState | null>(null)
  const layer = selection.length === 1 ? document.layers[selection[0]!] : undefined
  const image = layer?.type === 'image' ? layer : undefined
  const asset = image ? document.assets[image.assetId] : undefined
  const originSource = useMemo(() => {
    if (!asset) return undefined
    return resolveDocumentAssetUrl(asset)
    return undefined
  }, [asset])
  const isOrigin = selectedChannels.length === 0
  const isCurrentPreview = Boolean(image && asset && channelPreview?.layerId === image.id
    && channelPreview.target.documentId === document.id
    && channelPreview.target.sourceAsset === asset
    && sameChannels(channelPreview.channels, selectedChannels))

  const runChannelAction = useCallback(async (action: () => Promise<unknown>) => {
    setProcessorError(null)
    try {
      await action()
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      setProcessorError(processorErrorNotice(error))
    }
  }, [])

  useEffect(() => {
    if (!image) {
      setSelectedChannels([])
      return
    }
    if (channelPreview?.layerId !== image.id) setSelectedChannels([])
  }, [channelPreview?.layerId, image])

  /**
   * 按给定通道生成预览。**调用时**读取最新文档里的图层与资产（而不是闭包里的旧对象）：
   * 遮罩写回会让文档更新，旧对象引用会失效，而通道预览本身只依赖图层图像资产。
   */
  const generateChannelPreview = useCallback(async (channels: readonly ImageChannel[]): Promise<void> => {
    if (!processor || !image || channels.length === 0) return
    const latest = getCurrentDocument()
    const latestLayer = latest.id === document.id ? latest.layers[image.id] : undefined
    if (latestLayer?.type !== 'image') throw new ProcessorBoundaryError('target-changed', 'Channel preview target is no longer available')
    const latestAsset = latest.assets[latestLayer.assetId]
    if (!latestAsset) throw new ProcessorBoundaryError('target-changed', 'Channel preview source asset is no longer available')
    await processor.initialize()
    const resolved = await new AssetResolver().resolve(latestAsset)
    // 多选与单选都走 Rust（`channels` 是 additive 字段）：旧实现在多选时用 canvas 合成，
    // 既违反"MASK 编码必须走 Rust"，又在选中 alpha 时输出保留透明度的结果 —— 那种结果
    // 会被 `detect_mask_channel` 判成 Alpha 语义，与其亮度含义相反。
    const result = await processor.previewChannel({
      source: {
        assetId: latestAsset.id,
        blob: resolved.blob,
        width: latestAsset.width ?? latestLayer.size.width,
        height: latestAsset.height ?? latestLayer.size.height,
        mimeType: latestAsset.mimeType,
      },
      channel: channels[0]!,
      channels,
    })
    const after = getCurrentDocument()
    const afterLayer = after.id === document.id ? after.layers[image.id] : undefined
    if (afterLayer?.type !== 'image' || afterLayer.locked || after.assets[latestAsset.id] !== latestAsset) {
      throw new ProcessorBoundaryError('target-changed', 'Image changed while generating the channel preview; result was discarded')
    }
    setChannelPreview(image.id, channels, result, { documentId: document.id, sourceAsset: latestAsset })
  }, [document.id, getCurrentDocument, image, processor, setChannelPreview])

  const toggleChannel = useCallback(async (channel: ImageChannel) => {
    if (!processor || !image || !asset || processing) return
    const next = selectedChannels.includes(channel)
      ? selectedChannels.filter((item) => item !== channel)
      : [...selectedChannels, channel]
    setSelectedChannels(next)
    if (next.length === 0) {
      clearChannelPreview()
      return
    }
    setProcessing(true)
    try {
      await generateChannelPreview(next)
    } finally {
      setProcessing(false)
    }
  }, [asset, clearChannelPreview, generateChannelPreview, image, processing, processor, selectedChannels])

  const clearCurrentPreview = useCallback(() => {
    setSelectedChannels([])
    clearChannelPreview()
  }, [clearChannelPreview])

  const applyCurrentPreview = useCallback(async () => {
    if (!image || isOrigin || !isCurrentPreview || !channelPreview) return
    const label = channelPreview.channels.map((channel) => channel[0]!.toUpperCase() + channel.slice(1)).join(' + ')
    await applyProcessorResult(image.id, channelPreview.result, `${label} channel`, undefined, channelPreview.target)
    clearCurrentPreview()
  }, [applyProcessorResult, channelPreview, clearCurrentPreview, image, isCurrentPreview, isOrigin])

  /**
   * 覆盖度来源：当前预览结果（处理器产出的规范不透明灰度 PNG）。
   * `null` 表示预览已过期/目标已变，此时不允许落盘。
   */
  const channelResult = isCurrentPreview ? channelPreview?.result : undefined
  const hasMask = Boolean(image?.mask)

  /**
   * 遮罩写回之后刷新预览：文档更新会让既有预览按既有规则失效（`target.sourceAsset` 不再相等），
   * 不刷新就只能靠用户手动重选通道。刷新失败不隐藏：明确说明"遮罩已写入、预览刷新失败"。
   */
  const refreshPreviewAfterMaskWrite = useCallback(async (): Promise<void> => {
    if (selectedChannels.length === 0) return
    try {
      await generateChannelPreview(selectedChannels)
    } catch (error) {
      // 遮罩已写入但预览刷新失败：主文案是面板级说明，原始英文消息只进"详情"。
      setProcessorError(withPanelMessage(processorErrorNotice(error), 'panel.canvasforge.builtin.channels.refreshFailed'))
    }
  }, [generateChannelPreview, selectedChannels, t])

  /** Channels → 独立 Mask：把当前通道组合挂成图层遮罩（单一事务，可整体撤销）。 */
  const attachChannelMask = useCallback(async () => {
    if (!processor || !image || !asset || !channelResult || maskProcessing) return
    setMaskProcessing(true)
    try {
      await processor.initialize()
      const latest = getCurrentDocument()
      const latestLayer = latest.id === document.id ? latest.layers[image.id] : undefined
      if (latestLayer?.type !== 'image' || latestLayer.assetId !== asset.id || latest.assets[asset.id] !== asset) {
        throw new ProcessorBoundaryError('target-changed', 'Image changed while creating the channel mask; result was discarded')
      }
      if (latestLayer.mask) throw new ProcessorBoundaryError('mask-already-present', 'Layer already has a mask; combine with it instead')
      const maskAsset = await createProcessorDocumentAsset(`${image.id}:channel-mask:${channelResult.assetId}`, channelResult)
      const attachment = createAttachRasterMaskPatches(latest, image.id, {
        asset: maskAsset,
        sourceRevision: asset.checksum ?? '',
        origin: 'human',
        algorithm: 'channel-mask-v1',
      })
      if (attachment.error) throw new ProcessorBoundaryError('document-invalid', attachment.error)
      await applyPatches(attachment.patches, '通道生成遮罩')
      await refreshPreviewAfterMaskWrite()
    } finally {
      setMaskProcessing(false)
    }
  }, [applyPatches, asset, channelResult, document.id, getCurrentDocument, image, maskProcessing, processor, refreshPreviewAfterMaskWrite])

  /** Channels × 已有 Mask：按替换/相交/并集/相减合成（单一事务，可整体撤销）。 */
  const combineChannelMask = useCallback(async () => {
    if (!processor || !image || !channelResult || maskProcessing) return
    const maskAssetId = image.mask?.assetId
    const maskAsset = maskAssetId ? document.assets[maskAssetId] : undefined
    if (!maskAsset) return
    setMaskProcessing(true)
    try {
      await processor.initialize()
      const resolvedMask = await new AssetResolver().resolve(maskAsset)
      const result = await processor.combineMasks({
        base: {
          assetId: maskAsset.id,
          blob: resolvedMask.blob,
          width: maskAsset.width ?? image.size.width,
          height: maskAsset.height ?? image.size.height,
          mimeType: maskAsset.mimeType,
        },
        other: {
          assetId: channelResult.assetId,
          blob: channelResult.blob,
          width: channelResult.width,
          height: channelResult.height,
          mimeType: channelResult.mimeType,
        },
        operation: combineOperation,
      })
      const latest = getCurrentDocument()
      const latestLayer = latest.id === document.id ? latest.layers[image.id] : undefined
      const latestMaskAsset = maskAssetId ? latest.assets[maskAssetId] : undefined
      if (latestLayer?.type !== 'image' || latestLayer.mask?.assetId !== maskAsset.id || latestMaskAsset !== maskAsset) {
        throw new ProcessorBoundaryError('target-changed', 'Mask changed while combining; result was discarded')
      }
      const patches = await createProcessorAssetPatches(maskAsset.id, result)
      const label = t(COMBINE_OPERATION_KEYS[combineOperation])
      await applyPatches(patches, `合成遮罩（${label}）`)
      await refreshPreviewAfterMaskWrite()
    } finally {
      setMaskProcessing(false)
    }
  }, [applyPatches, channelResult, combineOperation, document.id, document.assets, getCurrentDocument, image, maskProcessing, processor, refreshPreviewAfterMaskWrite, t])

  return (
    <div className="canvasforge-properties-panel canvasforge-channels-panel" data-canvasforge-region="channels-panel">
      <section className="canvasforge-properties-section">
        <h3 className="canvasforge-properties-section-title">{t('panel.canvasforge.builtin.channels.section')}</h3>
        {processorError && <ProcessorErrorNotice notice={processorError} />}
        {!image ? <p className="canvasforge-placeholder-text">{t('panel.canvasforge.builtin.channels.empty')}</p> : (
          <>
            {/*
              用标准 segment，而不是自定义的 canvasforge-channel-* 类。
              通道选择与「保留/删除」「笔刷模式」是同一类控件（互斥单选），
              外观不该因为出现在别的面板里就变一套。
            */}
            <div className="canvasforge-segment" role="radiogroup" aria-label={t('panel.canvasforge.builtin.channels.channelGroup')}>
              <button
                type="button"
                role="radio"
                aria-checked={isOrigin}
                data-active={isOrigin}
                data-canvasforge-channel="origin"
                onClick={clearCurrentPreview}
              >
                {t('panel.canvasforge.builtin.channels.origin')}
              </button>
              {CHANNELS.map((channel) => {
                const selected = selectedChannels.includes(channel)
                return (
                  <button
                    key={channel}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-active={selected}
                    data-canvasforge-channel={channel}
                    data-canvasforge-channel-key={channel}
                    onClick={() => { void runChannelAction(() => toggleChannel(channel)) }}
                    disabled={processing}
                  >
                    {t(`panel.canvasforge.builtin.channels.name.${channel}`)}
                  </button>
                )
              })}
            </div>
            <div className="canvasforge-channel-tab-panel" role="region" aria-label={isOrigin ? t('panel.canvasforge.builtin.channels.originalPreview') : t('panel.canvasforge.builtin.channels.channelPreview', { channels: selectedChannels.map((channel) => t(`panel.canvasforge.builtin.channels.name.${channel}`)).join(' + ') })}>
              <img src={isOrigin ? originSource : isCurrentPreview ? channelPreview?.source : undefined} alt={isOrigin ? t('panel.canvasforge.builtin.channels.originalPreview') : t('panel.canvasforge.builtin.channels.previewAlt')} />
              {!isOrigin && !isCurrentPreview && <p className="canvasforge-placeholder-text">{processing ? t('panel.canvasforge.builtin.channels.generating') : t('panel.canvasforge.builtin.channels.selectCombination')}</p>}
            </div>
            <div className="canvasforge-property-actions canvasforge-channel-actions">
              <button type="button" disabled={isOrigin || !isCurrentPreview || processing} onClick={clearCurrentPreview}>{t('panel.canvasforge.builtin.channels.clear')}</button>
              <button type="button" disabled={isOrigin || !isCurrentPreview || processing} onClick={() => { void runChannelAction(applyCurrentPreview) }}>{t('panel.canvasforge.builtin.channels.apply')}</button>
            </div>
            <div className="canvasforge-property-actions canvasforge-channel-actions">
              {!hasMask && (
                <button
                  type="button"
                  data-testid="channel-to-mask"
                  disabled={isOrigin || !isCurrentPreview || processing || maskProcessing}
                  onClick={() => { void runChannelAction(attachChannelMask) }}
                >
                  {t('panel.canvasforge.builtin.channels.useAsMask')}
                </button>
              )}
              {hasMask && (
                <>
                  <select
                    aria-label={t('panel.canvasforge.builtin.channels.combineOperationLabel')}
                    data-testid="channel-combine-operation"
                    value={combineOperation}
                    disabled={processing || maskProcessing}
                    onChange={(event) => { setCombineOperation(event.target.value as MaskCombineOperation) }}
                  >
                    {COMBINE_OPERATIONS.map((operation) => (
                      <option key={operation} value={operation}>{t(COMBINE_OPERATION_KEYS[operation])}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    data-testid="channel-combine-mask"
                    disabled={isOrigin || !isCurrentPreview || processing || maskProcessing}
                    onClick={() => { void runChannelAction(combineChannelMask) }}
                  >
                    {t('panel.canvasforge.builtin.channels.combineWithMask')}
                  </button>
                </>
              )}
            </div>
            {hasMask && combineOperation === 'subtract' && (
              <p className="canvasforge-placeholder-text">{t('panel.canvasforge.builtin.channels.subtractWarning')}</p>
            )}
          </>
        )}
        <p className="canvasforge-placeholder-text">{t('panel.canvasforge.builtin.channels.hint')}</p>
      </section>
    </div>
  )
}

function sameChannels(left: readonly ImageChannel[], right: readonly ImageChannel[]): boolean {
  return left.length === right.length && left.every((channel) => right.includes(channel))
}

export const channelsPanelDefinition: PanelDefinition = { id: PANEL_ID, title: 'Channels', titleKey: 'panel.canvasforge.builtin.channels.title', component: ChannelsPanel as ComponentType<PanelProps>, defaultDock: 'right-bottom', order: 3 }
export const CHANNELS_PANEL_PLUGIN_ID = 'canvasforge.builtin.channels-panel'

export function createChannelsPanelPlugin(): ReactEditorPlugin {
  return { id: CHANNELS_PANEL_PLUGIN_ID, version: '1.0.0', setup(context) { return context.registerPanel(channelsPanelDefinition) } }
}
