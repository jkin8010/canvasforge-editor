import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react'
import { resolveDocumentAssetUrl } from '../../../core/assets/local-assets.js'

import type { EditorLayer } from '../../../core/index.js'
import { AssetResolver } from '../../../core/index.js'
import type { ApngInfoResult } from '../../../processor/apng-types.js'
import type { ApngDecodedFrame, ApngFramesResult } from '../../../processor/apng-frame-types.js'
import type { ApngTrimResult } from '../../../processor/apng-trim-types.js'
import type { ApngAlignResult } from '../../../processor/apng-align-types.js'
import { useEditor } from '../../editor/editor-context.js'
import { PngMetadataRequestGuard } from '../../png-metadata.js'
import { createApngTrimPatches } from '../../apng-trim.js'
import { createApngFrameLayerPatches, downloadPngBlob, safeApngFrameFileName } from '../../apng-frame.js'
import { APNG_LOOP_SELECTIONS, apngLoopSelectionToCount, downloadApngBlob, safeApngFileName, type ApngLoopSelection } from '../../apng-export.js'
import { summarizeApngInfo, type ApngInfoSummary } from '../../apng-info.js'
import { useI18n } from '../../../i18n/index.js'
import type { PanelDefinition, PanelProps, ReactEditorPlugin } from '../types.js'
import { ApngPlayer, type ApngPlayerFrame } from './apng-player.js'

/*
 * APNG 面板的五个子面板。
 *
 * 原本是纵向平铺的五块：当前帧、裁切帧、对齐参考帧、导出、帧详情。
 * 一次只能做一件事，却要滚过全部内容才能找到目标操作——改成 Tab 后
 * 标题即入口，活动面板之外的内容不再占位。
 */
type ApngPanelTab = 'frame' | 'trim' | 'align' | 'export' | 'details'

const APNG_TABS: readonly { id: ApngPanelTab; labelKey: string }[] = [
  { id: 'frame', labelKey: 'panel.canvasforge.builtin.properties.apng.frameActions.title' },
  { id: 'trim', labelKey: 'panel.canvasforge.builtin.properties.apng.trim.title' },
  { id: 'align', labelKey: 'panel.canvasforge.builtin.properties.apng.align.title' },
  { id: 'export', labelKey: 'panel.canvasforge.builtin.properties.apng.export.title' },
  { id: 'details', labelKey: 'panel.canvasforge.builtin.apng.frameDetails' },
]

const APNG_TAB_STORAGE_KEY = 'canvasforge.editor.apng.tab'

/** 读上次选的子面板；存储不可用或值非法时回到「当前帧」。 */
function readApngTab(): ApngPanelTab {
  try {
    const stored = globalThis.localStorage?.getItem(APNG_TAB_STORAGE_KEY)
    return APNG_TABS.some((tab) => tab.id === stored) ? (stored as ApngPanelTab) : 'frame'
  } catch {
    return 'frame'
  }
}

function writeApngTab(tab: ApngPanelTab): void {
  try {
    globalThis.localStorage?.setItem(APNG_TAB_STORAGE_KEY, tab)
  } catch {
    // 隐私模式下记不住分类不影响使用。
  }
}

function ApngContent({ layer }: { readonly layer: Extract<EditorLayer, { type: 'image' }> }): React.ReactNode {
  const { t } = useI18n()
  const { document, processor, applyPatches, setSelection } = useEditor()
  const [activeTab, setActiveTab] = useState<ApngPanelTab>(() => readApngTab())
  const [state, setState] = useState<'loading' | 'ready' | 'error' | 'unavailable'>('loading')
  const [summary, setSummary] = useState<ApngInfoSummary | null>(null)
  const [errorCode, setErrorCode] = useState<string | null>(null)
  const [playerFrames, setPlayerFrames] = useState<ApngPlayerFrame[]>([])
  const [decodedFrames, setDecodedFrames] = useState<readonly ApngDecodedFrame[]>([])
  const [selectedFrame, setSelectedFrame] = useState(0)
  const [frameBusy, setFrameBusy] = useState(false)
  const [frameError, setFrameError] = useState<{ code: string; message?: string } | null>(null)
  const [frameStatus, setFrameStatus] = useState<string | null>(null)
  const [threshold, setThreshold] = useState('1')
  const [padding, setPadding] = useState('0')
  const [anchor, setAnchor] = useState<'top-left' | 'center'>('top-left')
  const [trimPreview, setTrimPreview] = useState<ApngTrimResult | null>(null)
  const [trimError, setTrimError] = useState<{ code: string; message: string } | null>(null)
  const [trimBusy, setTrimBusy] = useState(false)
  const [alignReference, setAlignReference] = useState('0')
  const [alignAnchor, setAlignAnchor] = useState<'top-left' | 'center'>('top-left')
  const [alignMode, setAlignMode] = useState<'fixed-anchor' | 'preserve-motion'>('fixed-anchor')
  const [alignTargetX, setAlignTargetX] = useState('')
  const [alignTargetY, setAlignTargetY] = useState('')
  const [alignPreview, setAlignPreview] = useState<ApngAlignResult | null>(null)
  const [alignError, setAlignError] = useState<{ code: string; message: string } | null>(null)
  const [alignBusy, setAlignBusy] = useState(false)
  const [loopSelection, setLoopSelection] = useState<ApngLoopSelection>('keep')
  const [exportBusy, setExportBusy] = useState(false)
  const [exportStatus, setExportStatus] = useState<string | null>(null)
  const [exportError, setExportError] = useState<{ code: string; message: string } | null>(null)
  const trimGuardRef = useRef(new PngMetadataRequestGuard())
  const alignGuardRef = useRef(new PngMetadataRequestGuard())
  const guardRef = useRef(new PngMetadataRequestGuard())
  const urlsRef = useRef<string[]>([])
  const asset = layer.assetId ? document.assets[layer.assetId] : undefined
  const assetSourceKey = resolveDocumentAssetUrl(asset) ?? (asset?.source.kind === 'local' ? asset.source.key : '')

  useEffect(() => {
    const guard = guardRef.current
    const token = guard.begin()
    setSummary(null)
    setErrorCode(null)
    setPlayerFrames([])
    setDecodedFrames([])
    setSelectedFrame(0)
    setFrameError(null)
    setFrameStatus(null)
    const supported = Boolean(processor?.apngInfo) && Boolean(processor?.capabilities.has('apng-info'))
    if (!asset || asset.mimeType !== 'image/png' || !supported) {
      setState('unavailable')
      return
    }
    setState('loading')
    void (async () => {
      try {
        const resolved = await new AssetResolver().resolve(asset)
        if (!resolved.blob) {
          if (guard.isCurrent(token)) { setState('error'); setErrorCode('MISSING_ASSET') }
          return
        }
        const result: ApngInfoResult = await processor!.apngInfo!({
          source: { blob: resolved.blob, width: asset.width ?? 1, height: asset.height ?? 1, mimeType: asset.mimeType },
        })
        if (!guard.isCurrent(token)) return
        if (!result.ok) { setState('error'); setErrorCode(result.error.code); return }
        setSummary(summarizeApngInfo(result))
        setState('ready')
        if (!result.animated) return
        if (!processor!.apngFrames || !processor!.capabilities.has('apng-frames')) return
        const decoded: ApngFramesResult = await processor!.apngFrames!({
          source: { blob: resolved.blob, width: asset.width ?? 1, height: asset.height ?? 1, mimeType: asset.mimeType },
        })
        if (!guard.isCurrent(token)) return
        if (!decoded.ok || !decoded.animated) return
        const urls: string[] = []
        try {
          for (const frame of decoded.frames) {
            const binary = atob(frame.pngBase64)
            const bytes = new Uint8Array(binary.length)
            for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
            urls.push(URL.createObjectURL(new Blob([bytes], { type: 'image/png' })))
          }
          if (!guard.isCurrent(token)) { urls.forEach((url) => URL.revokeObjectURL(url)); return }
          urlsRef.current.forEach((url) => URL.revokeObjectURL(url))
          urlsRef.current = urls
          setDecodedFrames(decoded.frames)
          setSelectedFrame(0)
          setPlayerFrames(decoded.frames.map((frame, index) => ({
            index,
            url: urls[index]!,
            durationMs: frame.durationMs,
            width: frame.width,
            height: frame.height,
          })))
        } catch {
          urls.forEach((url) => URL.revokeObjectURL(url))
        }
      } catch {
        if (guard.isCurrent(token)) { setState('error'); setErrorCode('UNKNOWN') }
      }
    })()
    return () => {
      guard.invalidate()
      urlsRef.current.forEach((url) => URL.revokeObjectURL(url))
      urlsRef.current = []
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer.id, layer.assetId, assetSourceKey, processor])

  useEffect(() => {
    setSelectedFrame(0)
    setFrameError(null)
    setFrameStatus(null)
    setFrameBusy(false)
    trimGuardRef.current.invalidate()
    setTrimPreview(null)
    setTrimError(null)
    setTrimBusy(false)
    alignGuardRef.current.invalidate()
    setAlignReference('0')
    setAlignMode('fixed-anchor')
    setAlignTargetX('')
    setAlignTargetY('')
    setAlignPreview(null)
    setAlignError(null)
    setAlignBusy(false)
  }, [layer.id, layer.assetId, assetSourceKey])

  const trimSupported = Boolean(processor?.apngTrim) && Boolean(processor?.capabilities.has('apng-trim'))
  const alignSupported = Boolean(processor?.apngAlign) && Boolean(processor?.capabilities.has('apng-align'))
  const alignFrameCount = summary?.numFrames ?? 0
  const alignReferenceNumber = Number(alignReference)
  const alignReferenceValid = Number.isInteger(alignReferenceNumber) && alignReferenceNumber >= 0 && alignReferenceNumber < alignFrameCount
  const alignTargetBlank = alignTargetX.trim() === '' && alignTargetY.trim() === ''
  const alignTargetXNumber = Number(alignTargetX)
  const alignTargetYNumber = Number(alignTargetY)
  const alignTargetValid = alignTargetBlank || (
    alignTargetX.trim() !== '' && alignTargetY.trim() !== ''
    && Number.isInteger(alignTargetXNumber) && Number.isInteger(alignTargetYNumber)
    && alignTargetXNumber >= 0 && alignTargetYNumber >= 0
    && alignTargetXNumber <= (summary?.width ?? 0) && alignTargetYNumber <= (summary?.height ?? 0)
  )
  const alignOptions = (): { referenceFrame: number; anchor: 'top-left' | 'center'; mode: 'fixed-anchor' | 'preserve-motion'; target?: { x: number; y: number } } => ({
    referenceFrame: alignReferenceNumber,
    anchor: alignAnchor,
    mode: alignMode,
    ...(alignTargetBlank ? {} : { target: { x: alignTargetXNumber, y: alignTargetYNumber } }),
  })

  async function resolveSource(): Promise<{ blob: Blob; width: number; height: number; mimeType: string } | null> {
    if (!asset) return null
    const resolved = await new AssetResolver().resolve(asset)
    if (!resolved.blob) return null
    return { blob: resolved.blob, width: asset.width ?? 1, height: asset.height ?? 1, mimeType: asset.mimeType }
  }

  async function previewTrim(): Promise<void> {
    if (!trimSupported || !processor?.apngTrim || trimBusy) return
    const token = trimGuardRef.current.begin()
    setTrimBusy(true)
    setTrimError(null)
    try {
      const source = await resolveSource()
      if (!source) { setTrimError({ code: 'MISSING_ASSET', message: '' }); return }
      const result = await processor.apngTrim({
        source,
        options: { threshold: Number(threshold), padding: Number(padding), anchor },
      })
      if (!trimGuardRef.current.isCurrent(token)) return
      setTrimPreview(result)
      if (!result.ok) setTrimError(result.error)
    } catch {
      if (trimGuardRef.current.isCurrent(token)) setTrimError({ code: 'UNKNOWN', message: '' })
    } finally {
      if (trimGuardRef.current.isCurrent(token)) setTrimBusy(false)
    }
  }

  async function applyTrim(): Promise<void> {
    if (!trimSupported || !processor?.apngTrim || trimBusy || !trimPreview?.ok) return
    const token = trimGuardRef.current.begin()
    setTrimBusy(true)
    setTrimError(null)
    try {
      const source = await resolveSource()
      if (!source) { setTrimError({ code: 'MISSING_ASSET', message: '' }); return }
      const result = await processor.apngTrim({ source, options: { threshold: Number(threshold), padding: Number(padding), anchor } })
      if (!trimGuardRef.current.isCurrent(token)) return
      if (!result.ok) { setTrimError(result.error); return }
      setTrimPreview(result)
      if (!result.changed) return
      const dataUrl = await blobToDataUrl(result.blob)
      if (!trimGuardRef.current.isCurrent(token)) return
      const patches = createApngTrimPatches(document, layer.id, dataUrl)
      if (!patches.applied) { setTrimError({ code: patches.reason.toUpperCase(), message: '' }); return }
      await applyPatches(patches.patches as never, 'Trim APNG frames')
      setTrimPreview(null)
    } catch {
      if (trimGuardRef.current.isCurrent(token)) setTrimError({ code: 'UNKNOWN', message: '' })
    } finally {
      if (trimGuardRef.current.isCurrent(token)) setTrimBusy(false)
    }
  }

  async function previewAlign(): Promise<void> {
    if (!alignSupported || !processor?.apngAlign || alignBusy || !alignReferenceValid || !alignTargetValid) return
    const token = alignGuardRef.current.begin()
    setAlignBusy(true)
    setAlignError(null)
    try {
      const source = await resolveSource()
      if (!source) { setAlignError({ code: 'MISSING_ASSET', message: '' }); return }
      const result = await processor.apngAlign({ source, options: alignOptions() })
      if (!alignGuardRef.current.isCurrent(token)) return
      setAlignPreview(result)
      if (!result.ok) setAlignError(result.error)
    } catch {
      if (alignGuardRef.current.isCurrent(token)) setAlignError({ code: 'UNKNOWN', message: '' })
    } finally {
      if (alignGuardRef.current.isCurrent(token)) setAlignBusy(false)
    }
  }

  async function applyAlign(): Promise<void> {
    if (!alignSupported || !processor?.apngAlign || alignBusy || !alignPreview?.ok || !alignPreview.changed || !alignReferenceValid || !alignTargetValid) return
    const token = alignGuardRef.current.begin()
    setAlignBusy(true)
    setAlignError(null)
    try {
      const source = await resolveSource()
      if (!source) { setAlignError({ code: 'MISSING_ASSET', message: '' }); return }
      const result = await processor.apngAlign({ source, options: alignOptions() })
      if (!alignGuardRef.current.isCurrent(token)) return
      if (!result.ok) { setAlignError(result.error); return }
      setAlignPreview(result)
      if (!result.changed) return
      const dataUrl = await blobToDataUrl(result.blob)
      if (!alignGuardRef.current.isCurrent(token)) return
      const patches = createApngTrimPatches(document, layer.id, dataUrl)
      if (!patches.applied) { setAlignError({ code: patches.reason.toUpperCase(), message: '' }); return }
      await applyPatches(patches.patches as never, 'Align APNG frames to reference')
      setAlignPreview(null)
    } catch {
      if (alignGuardRef.current.isCurrent(token)) setAlignError({ code: 'UNKNOWN', message: '' })
    } finally {
      if (alignGuardRef.current.isCurrent(token)) setAlignBusy(false)
    }
  }

  const exportSupported = Boolean(processor?.apngExport) && Boolean(processor?.capabilities.has('apng-export'))

  async function exportApng(): Promise<void> {
    if (!exportSupported || !processor?.apngExport || exportBusy) return
    setExportBusy(true)
    setExportError(null)
    setExportStatus(null)
    try {
      const source = await resolveSource()
      if (!source) { setExportError({ code: 'MISSING_ASSET', message: '' }); return }
      const result = await processor.apngExport({ source, loopCount: apngLoopSelectionToCount(loopSelection) })
      if (!result.ok) { setExportError(result.error); return }
      const name = safeApngFileName(layer.name)
      downloadApngBlob(result.blob, name)
      setExportStatus(t('panel.canvasforge.builtin.properties.apng.export.status', { frames: result.frameCount, loop: result.loopCount }))
    } catch {
      setExportError({ code: 'UNKNOWN', message: '' })
    } finally {
      setExportBusy(false)
    }
  }

  const handleSelectFrame = useCallback((index: number) => {
    setSelectedFrame(index)
    setFrameError(null)
  }, [])
  const selected = decodedFrames[selectedFrame]

  async function exportFramePng(): Promise<void> {
    if (!selected || frameBusy) return
    setFrameBusy(true)
    setFrameError(null)
    setFrameStatus(null)
    try {
      const binary = atob(selected.pngBase64)
      const bytes = new Uint8Array(binary.length)
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
      downloadPngBlob(new Blob([bytes], { type: 'image/png' }), safeApngFrameFileName(layer.name, selectedFrame))
      setFrameStatus(t('panel.canvasforge.builtin.properties.apng.frameActions.exported', { frame: selectedFrame }))
    } catch {
      setFrameError({ code: 'EXPORT_FAILED' })
    } finally {
      setFrameBusy(false)
    }
  }

  async function useFrameAsLayer(): Promise<void> {
    if (!selected || frameBusy) return
    setFrameBusy(true)
    setFrameError(null)
    setFrameStatus(null)
    try {
      const layerId = `apng-frame-layer-${crypto.randomUUID()}`
      const assetId = `apng-frame-asset-${crypto.randomUUID()}`
      const patches = createApngFrameLayerPatches(document, {
        layerName: layer.name,
        frameIndex: selectedFrame,
        pngBase64: selected.pngBase64,
        width: selected.width,
        height: selected.height,
        layerId,
        assetId,
      })
      await applyPatches(patches as never, 'Use APNG frame as layer')
      setSelection([layerId])
      setFrameStatus(t('panel.canvasforge.builtin.properties.apng.frameActions.layerCreated', { frame: selectedFrame }))
    } catch {
      setFrameError({ code: 'LAYER_FAILED' })
    } finally {
      setFrameBusy(false)
    }
  }

  return (
    <section
      className="canvasforge-properties-section"
      data-canvasforge-region="apng-info"
      data-canvasforge-apng-state={state}
      data-canvasforge-apng-summary={summary ? (summary.animated ? 'animated' : 'static') : undefined}
      data-canvasforge-apng-selected-frame={summary?.animated ? selectedFrame : undefined}
    >
      <h3 className="canvasforge-properties-section-title">{t('panel.canvasforge.builtin.apng.title')}</h3>
      {state === 'unavailable' && (
        <p className="canvasforge-placeholder-text" data-canvasforge-apng-unavailable>{t('panel.canvasforge.builtin.apng.unavailable')}</p>
      )}
      {state === 'loading' && <p className="canvasforge-placeholder-text">{t('panel.canvasforge.builtin.properties.pngMetadata.loading')}</p>}
      {state === 'error' && <p className="canvasforge-selection-options-notice" role="alert" data-canvasforge-apng-error={errorCode}>{t('panel.canvasforge.builtin.apng.error')} — {errorCode}</p>}
      {state === 'ready' && summary && (
        <div className="canvasforge-apng-info-body">
          <p className="canvasforge-placeholder-text" data-canvasforge-apng-summary-text data-canvasforge-apng-summary={summary.animated ? 'animated' : 'static'}>
            {summary.animated
              ? t('panel.canvasforge.builtin.properties.apng.summary', {
                  frames: summary.numFrames,
                  loop: summary.infiniteLoop ? t('panel.canvasforge.builtin.properties.apng.infinite') : String(summary.loopCount),
                  width: summary.width,
                  height: summary.height,
                })
              : t('panel.canvasforge.builtin.properties.apng.notAnimated')}
          </p>
          {summary.animated && playerFrames.length > 0 && <ApngPlayer frames={playerFrames} selectedFrame={selectedFrame} onSelectFrame={handleSelectFrame} />}
          {/*
            子面板 Tab。
            播放器留在 Tab 之上——预览是看帧的入口，任何时候都要可见；
            下面五个子面板各自只在一件事上展开。
          */}
          {summary.animated && (
            <div className="canvasforge-segment canvasforge-apng-tabs" role="tablist" data-canvasforge-apng-tabs>
              {APNG_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  data-active={activeTab === tab.id}
                  data-canvasforge-apng-tab={tab.id}
                  onClick={() => {
                    setActiveTab(tab.id)
                    writeApngTab(tab.id)
                  }}
                >
                  {t(tab.labelKey)}
                </button>
              ))}
            </div>
          )}
          {summary.animated && activeTab === 'frame' && decodedFrames.length > 0 && (
            <div className="canvasforge-apng-frame-actions" data-canvasforge-apng-frame-actions>
              <h4>{t('panel.canvasforge.builtin.properties.apng.frameActions.title')}</h4>
              {selected && (
                <p className="canvasforge-placeholder-text" data-canvasforge-apng-selected-detail data-canvasforge-apng-selected-frame={selectedFrame}>
                  {t('panel.canvasforge.builtin.properties.apng.frameActions.selected', {
                    index: selectedFrame + 1,
                    rect: `${selected.x},${selected.y} ${selected.width}×${selected.height}`,
                    delay: Math.round(selected.durationMs * 10) / 10,
                    dispose: selected.disposeOpName,
                    blend: selected.blendOpName,
                  })}
                </p>
              )}
              <div className="canvasforge-apng-frame-action-buttons">
                <button type="button" data-canvasforge-apng-frame-action="export-png" disabled={frameBusy || !selected} onClick={() => { void exportFramePng() }}>
                  {t('panel.canvasforge.builtin.properties.apng.frameActions.exportPng')}
                </button>
                <button type="button" data-canvasforge-apng-frame-action="use-as-layer" disabled={frameBusy || !selected} onClick={() => { void useFrameAsLayer() }}>
                  {t('panel.canvasforge.builtin.properties.apng.frameActions.useAsLayer')}
                </button>
              </div>
              {frameStatus && <p className="canvasforge-placeholder-text" data-canvasforge-apng-frame-status>{frameStatus}</p>}
              {frameError && <p className="canvasforge-selection-options-notice" role="alert" data-canvasforge-apng-frame-error={frameError.code}>{t('panel.canvasforge.builtin.properties.apng.frameActions.failed')} — {frameError.code}</p>}
            </div>
          )}
          {summary.animated && activeTab === 'trim' && trimSupported && (
            <div className="canvasforge-apng-trim" data-canvasforge-region="apng-trim">
              <h4>{t('panel.canvasforge.builtin.properties.apng.trim.title')}</h4>
              <div className="canvasforge-apng-trim-controls">
                <label><span>{t('panel.canvasforge.builtin.properties.apng.trim.threshold')}</span><input data-canvasforge-apng-trim-input="threshold" type="number" min={0} max={255} value={threshold} disabled={trimBusy} onChange={(event) => setThreshold(event.target.value)} /></label>
                <label><span>{t('panel.canvasforge.builtin.properties.apng.trim.padding')}</span><input data-canvasforge-apng-trim-input="padding" type="number" min={0} max={256} value={padding} disabled={trimBusy} onChange={(event) => setPadding(event.target.value)} /></label>
                <label><span>{t('panel.canvasforge.builtin.properties.apng.trim.anchor')}</span>
                  <select data-canvasforge-apng-trim-input="anchor" value={anchor} disabled={trimBusy} onChange={(event) => setAnchor(event.target.value === 'center' ? 'center' : 'top-left')}>
                    <option value="top-left">{t('panel.canvasforge.builtin.properties.apng.trim.anchorTopLeft')}</option>
                    <option value="center">{t('panel.canvasforge.builtin.properties.apng.trim.anchorCenter')}</option>
                  </select>
                </label>
              </div>
              <div className="canvasforge-apng-trim-actions">
                <button type="button" data-canvasforge-apng-trim-action="preview" disabled={trimBusy} onClick={() => { void previewTrim() }}>{t('panel.canvasforge.builtin.properties.apng.trim.preview')}</button>
                <button type="button" data-canvasforge-apng-trim-action="apply" disabled={trimBusy || !trimPreview?.ok || !trimPreview.changed} onClick={() => { void applyTrim() }}>{t('panel.canvasforge.builtin.properties.apng.trim.apply')}</button>
                <button type="button" data-canvasforge-apng-trim-action="cancel" disabled={trimBusy} onClick={() => { setTrimPreview(null); setTrimError(null) }}>{t('panel.canvasforge.builtin.properties.apng.trim.cancel')}</button>
              </div>
              {trimPreview && trimPreview.ok && (
                <p className="canvasforge-placeholder-text" data-canvasforge-apng-trim-preview data-canvasforge-apng-trim-changed={trimPreview.changed ? 'true' : 'false'}>
                  {t('panel.canvasforge.builtin.properties.apng.trim.previewText', {
                    fromWidth: trimPreview.fromCanvas.width, fromHeight: trimPreview.fromCanvas.height,
                    toWidth: trimPreview.toCanvas.width, toHeight: trimPreview.toCanvas.height,
                    frames: trimPreview.frameCount,
                  })}
                  {trimPreview.changed ? ` · ${t('panel.canvasforge.builtin.properties.apng.trim.changed')}` : ` · ${t('panel.canvasforge.builtin.properties.apng.trim.noop')}`}
                </p>
              )}
              {trimError && <p className="canvasforge-selection-options-notice" role="alert" data-canvasforge-apng-trim-error={trimError.code}>{t('panel.canvasforge.builtin.properties.apng.trim.failed')} — {trimError.code}</p>}
            </div>
          )}
          {summary.animated && activeTab === 'align' && alignSupported && (
            <div className="canvasforge-apng-align" data-canvasforge-region="apng-align" data-canvasforge-apng-align>
              <h4>{t('panel.canvasforge.builtin.properties.apng.align.title')}</h4>
              <p className="canvasforge-placeholder-text" data-canvasforge-apng-align-hint>{alignMode === 'preserve-motion' ? t('panel.canvasforge.builtin.properties.apng.align.hintPreserve') : t('panel.canvasforge.builtin.properties.apng.align.hintFixed')}</p>
              <div className="canvasforge-apng-trim-controls">
                <label><span>{t('panel.canvasforge.builtin.properties.apng.align.reference')}</span>
                  <input data-canvasforge-apng-align-reference type="number" min={0} max={Math.max(0, alignFrameCount - 1)} value={alignReference} disabled={alignBusy} onChange={(event) => { setAlignReference(event.target.value); setAlignPreview(null); setAlignError(null) }} />
                </label>
                <label><span>{t('panel.canvasforge.builtin.properties.apng.align.anchor')}</span>
                  <select data-canvasforge-apng-align-anchor value={alignAnchor} disabled={alignBusy} onChange={(event) => { setAlignAnchor(event.target.value === 'center' ? 'center' : 'top-left'); setAlignPreview(null); setAlignError(null) }}>
                    <option value="top-left">{t('panel.canvasforge.builtin.properties.apng.trim.anchorTopLeft')}</option>
                    <option value="center">{t('panel.canvasforge.builtin.properties.apng.trim.anchorCenter')}</option>
                  </select>
                </label>
                <label><span>{t('panel.canvasforge.builtin.properties.apng.align.mode')}</span>
                  <select data-canvasforge-apng-align-mode value={alignMode} disabled={alignBusy} onChange={(event) => { setAlignMode(event.target.value === 'preserve-motion' ? 'preserve-motion' : 'fixed-anchor'); setAlignPreview(null); setAlignError(null) }}>
                    <option value="fixed-anchor">{t('panel.canvasforge.builtin.properties.apng.align.modeFixed')}</option>
                    <option value="preserve-motion">{t('panel.canvasforge.builtin.properties.apng.align.modePreserve')}</option>
                  </select>
                </label>
                <label><span>{t('panel.canvasforge.builtin.properties.apng.align.targetX')}</span>
                  <input data-canvasforge-apng-align-target-x type="number" min={0} max={summary.width} placeholder={t('panel.canvasforge.builtin.properties.apng.align.targetAuto')} value={alignTargetX} disabled={alignBusy} onChange={(event) => { setAlignTargetX(event.target.value); setAlignPreview(null); setAlignError(null) }} />
                </label>
                <label><span>{t('panel.canvasforge.builtin.properties.apng.align.targetY')}</span>
                  <input data-canvasforge-apng-align-target-y type="number" min={0} max={summary.height} placeholder={t('panel.canvasforge.builtin.properties.apng.align.targetAuto')} value={alignTargetY} disabled={alignBusy} onChange={(event) => { setAlignTargetY(event.target.value); setAlignPreview(null); setAlignError(null) }} />
                </label>
                <button type="button" data-canvasforge-apng-align-suggest disabled={alignBusy || !alignPreview?.ok} onClick={() => {
                  if (!alignPreview?.ok) return
                  setAlignTargetX(String(alignPreview.suggestedTarget.x))
                  setAlignTargetY(String(alignPreview.suggestedTarget.y))
                  setAlignPreview(null)
                  setAlignError(null)
                }}>{t('panel.canvasforge.builtin.properties.apng.align.suggest')}</button>
              </div>
              {!alignTargetValid && <p className="canvasforge-selection-options-notice" role="alert" data-canvasforge-apng-align-target-error>{t('panel.canvasforge.builtin.properties.apng.align.targetInvalid')}</p>}
              <div className="canvasforge-apng-trim-actions">
                <button type="button" data-canvasforge-apng-align-preview disabled={alignBusy || !alignReferenceValid || !alignTargetValid} onClick={() => { void previewAlign() }}>{t('panel.canvasforge.builtin.properties.apng.align.preview')}</button>
                <button type="button" data-canvasforge-apng-align-apply disabled={alignBusy || !alignReferenceValid || !alignTargetValid || !alignPreview?.ok || !alignPreview.changed} onClick={() => { void applyAlign() }}>{t('panel.canvasforge.builtin.properties.apng.align.apply')}</button>
                <button type="button" data-canvasforge-apng-align-cancel disabled={alignBusy} onClick={() => { setAlignPreview(null); setAlignError(null) }}>{t('panel.canvasforge.builtin.properties.apng.align.cancel')}</button>
              </div>
              {alignPreview && alignPreview.ok && (
                <p className="canvasforge-placeholder-text" data-canvasforge-apng-align-status data-canvasforge-apng-align-changed={alignPreview.changed ? 'true' : 'false'}>
                  {t('panel.canvasforge.builtin.properties.apng.align.previewText', {
                    fromWidth: alignPreview.fromCanvas.width, fromHeight: alignPreview.fromCanvas.height,
                    toWidth: alignPreview.toCanvas.width, toHeight: alignPreview.toCanvas.height,
                    reference: alignPreview.referenceFrame, frames: alignPreview.frameCount,
                    mode: alignPreview.mode,
                    targetX: alignTargetBlank ? alignPreview.referenceAnchor.x : alignTargetXNumber,
                    targetY: alignTargetBlank ? alignPreview.referenceAnchor.y : alignTargetYNumber,
                    deltaX: alignPreview.globalDelta.x, deltaY: alignPreview.globalDelta.y,
                    suggestedX: alignPreview.suggestedTarget.x, suggestedY: alignPreview.suggestedTarget.y,
                  })}
                  {alignPreview.changed ? ` · ${t('panel.canvasforge.builtin.properties.apng.align.changed')}` : ` · ${t('panel.canvasforge.builtin.properties.apng.trim.noop')}`}
                </p>
              )}
              {alignError && <p className="canvasforge-selection-options-notice" role="alert" data-canvasforge-apng-align-error={alignError.code}>{t('panel.canvasforge.builtin.properties.apng.align.failed')} — {alignError.code}</p>}
            </div>
          )}
          {summary.animated && activeTab === 'export' && exportSupported && (
            <div className="canvasforge-apng-export" data-canvasforge-apng-export>
              <h4>{t('panel.canvasforge.builtin.properties.apng.export.title')}</h4>
              <div className="canvasforge-apng-export-controls">
                <label><span>{t('panel.canvasforge.builtin.properties.apng.export.loop')}</span>
                  <select data-canvasforge-apng-export-loop value={loopSelection} disabled={exportBusy} onChange={(event) => setLoopSelection(event.target.value as ApngLoopSelection)}>
                    {APNG_LOOP_SELECTIONS.map((selection) => (
                      <option key={selection} value={selection}>
                        {/*
                          循环次数也要有单位。
                          裸数字（1/2/3/5）在中文界面里读不出"这是循环几次"。
                        */}
                        {selection === 'keep'
                          ? t('panel.canvasforge.builtin.properties.apng.export.keep')
                          : selection === 'infinite'
                            ? t('panel.canvasforge.builtin.properties.apng.export.infinite')
                            : t('panel.canvasforge.builtin.properties.apng.export.loopTimes', { count: selection })}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" data-canvasforge-apng-export-action="download" disabled={exportBusy} onClick={() => { void exportApng() }}>
                  {exportBusy ? t('panel.canvasforge.builtin.properties.apng.export.exporting') : t('panel.canvasforge.builtin.properties.apng.export.download')}
                </button>
              </div>
              {exportStatus && <p className="canvasforge-placeholder-text" data-canvasforge-apng-export-status>{exportStatus}</p>}
              {exportError && <p className="canvasforge-selection-options-notice" role="alert" data-canvasforge-apng-export-error={exportError.code}>{t('panel.canvasforge.builtin.properties.apng.export.failed')} — {exportError.code}</p>}
            </div>
          )}
          {summary.animated && activeTab === 'details' && (
            <details className="canvasforge-apng-details" data-canvasforge-apng-details open>
              <summary>{t('panel.canvasforge.builtin.apng.frameDetails')}</summary>
              {summary.frames.map((frame) => (
                // 帧信息分三段：帧号 / 尺寸与时长 / 处置方式。
                // 原来把五六项用 · 串在一行 <code> 里，窄面板下读不出哪项是哪项。
                <div className="canvasforge-apng-frame-row" key={frame.index} data-canvasforge-apng-frame={frame.index}>
                  <span className="canvasforge-apng-frame-index">{t('panel.canvasforge.builtin.properties.apng.frame', { index: frame.index + 1 })}</span>
                  <span className="canvasforge-apng-frame-metrics">
                    {frame.rect}
                    <span className="canvasforge-apng-frame-sep">·</span>
                    {Math.round(frame.delayMs * 10) / 10} ms
                  </span>
                  <span className="canvasforge-apng-frame-mode">
                    {t(frame.disposeKey)}
                    <span className="canvasforge-apng-frame-sep">·</span>
                    {t(frame.blendKey)}
                    {frame.usesDefaultImage ? ` · ${t('panel.canvasforge.builtin.properties.apng.defaultImage')}` : ''}
                  </span>
                </div>
              ))}
            </details>
          )}
        </div>
      )}
    </section>
  )
}

function ApngPanel(_: PanelProps): React.ReactNode {
  const { t } = useI18n()
  const { document, selection } = useEditor()
  const layer = selection[0] ? document.layers[selection[0]] : undefined
  if (!layer || layer.type !== 'image') {
    return (
      <div className="canvasforge-apng-panel" data-canvasforge-region="apng-info" data-canvasforge-apng-state="empty">
        <p className="canvasforge-placeholder-text">{t('panel.canvasforge.builtin.apng.empty')}</p>
      </div>
    )
  }
  return <div className="canvasforge-apng-panel"><ApngContent layer={layer} /></div>
}

export const apngPanelDefinition: PanelDefinition = {
  id: 'canvasforge.builtin.apng',
  title: 'APNG',
  titleKey: 'panel.canvasforge.builtin.apng.title',
  component: ApngPanel as ComponentType<PanelProps>,
  defaultDock: 'right-bottom',
  order: 11,
}

export const APNG_PANEL_PLUGIN_ID = 'canvasforge.builtin.apng-panel'

export function createApngPanelPlugin(): ReactEditorPlugin {
  return {
    id: APNG_PANEL_PLUGIN_ID,
    version: '1.0.0',
    setup(context) {
      return context.registerPanel(apngPanelDefinition)
    },
  }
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
