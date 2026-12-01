import { useEffect, useRef, useState, type ComponentType } from 'react'
import { resolveDocumentAssetUrl } from '../../../core/assets/local-assets.js'

import type { EditorLayer } from '../../../core/index.js'
import { AssetResolver } from '../../../core/index.js'
import type { ImageMetadataResult } from '../../../processor/image-metadata-types.js'
import type { PngMetadataResult, PngMetadataSuccess } from '../../../processor/png-metadata-types.js'
import type { PngMetadataTextEdit, PngMetadataWriteSpec } from '../../../processor/png-metadata-write-types.js'
import { useEditor } from '../../editor/editor-context.js'
import { createPngMetadataPatches } from '../../image-metadata-edit.js'
import {
  summarizeImageMetadata,
  type ImageMetadataSummary,
} from '../../image-metadata.js'
import { PngMetadataRequestGuard, summarizePngMetadata, type PngMetadataSummary } from '../../png-metadata.js'
import type { PanelDefinition, PanelProps, ReactEditorPlugin } from '../types.js'
import { useI18n } from '../../../i18n/index.js'

interface DraftText {
  readonly id: number
  keyword: string
  text: string
  originalKeyword?: string
  originalText?: string
  removed: boolean
}

/** E5-PNGMETA-01 / 02 / 03 / 04：Properties 内的「图片元信息」面板与 PNG 元数据编辑。 */
export function ImageMetadataContent({ layer }: { readonly layer: Extract<EditorLayer, { type: 'image' }> }): React.ReactNode {
  const { t } = useI18n()
  const { document, processor, applyPatches } = useEditor()
  const [state, setState] = useState<'loading' | 'ready' | 'error' | 'unavailable'>('loading')
  const [summary, setSummary] = useState<ImageMetadataSummary | null>(null)
  const [pngSummary, setPngSummary] = useState<PngMetadataSummary | null>(null)
  const [pngData, setPngData] = useState<PngMetadataSuccess | null>(null)
  const [errorCode, setErrorCode] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [draftTexts, setDraftTexts] = useState<DraftText[]>([])
  const [draftGamma, setDraftGamma] = useState('')
  const [draftPhysX, setDraftPhysX] = useState('')
  const [draftPhysY, setDraftPhysY] = useState('')
  const [draftPhysUnit, setDraftPhysUnit] = useState<0 | 1>(1)
  const [saving, setSaving] = useState(false)
  const [writeError, setWriteError] = useState<{ code: string; message: string } | null>(null)
  const draftId = useRef(0)
  const guardRef = useRef(new PngMetadataRequestGuard())
  const asset = layer.assetId ? document.assets[layer.assetId] : undefined
  const assetSourceKey = resolveDocumentAssetUrl(asset) ?? (asset?.source.kind === 'local' ? asset.source.key : '')
  const canWrite = Boolean(processor?.updatePngMetadata) && Boolean(processor?.capabilities.has('png-metadata-write')) && asset?.mimeType === 'image/png'

  useEffect(() => {
    const guard = guardRef.current
    const token = guard.begin()
    setEditing(false)
    setWriteError(null)
    const imageSupported = Boolean(processor?.imageMetadata) && Boolean(processor?.capabilities.has('image-metadata'))
    const pngSupported = Boolean(processor?.pngMetadata) && Boolean(processor?.capabilities.has('png-metadata'))
    if (!imageSupported && !pngSupported) {
      setState('unavailable')
      setSummary(null)
      setPngSummary(null)
      setPngData(null)
      setErrorCode(null)
      return
    }
    setState('loading')
    setSummary(null)
    setPngSummary(null)
    setPngData(null)
    setErrorCode(null)
    const currentAsset = layer.assetId ? document.assets[layer.assetId] : undefined
    if (!currentAsset) {
      setState('error')
      setErrorCode('MISSING_ASSET')
      return
    }
    void (async () => {
      try {
        const resolved = await new AssetResolver().resolve(currentAsset)
        if (!resolved.blob) {
          if (guard.isCurrent(token)) {
            setState('error')
            setErrorCode('MISSING_ASSET')
          }
          return
        }
        const source = {
          blob: resolved.blob,
          width: currentAsset.width ?? 1,
          height: currentAsset.height ?? 1,
          mimeType: currentAsset.mimeType,
        }
        if (imageSupported) {
          const result: ImageMetadataResult = await processor!.imageMetadata!({ source })
          if (!guard.isCurrent(token)) return
          if (!result.ok) {
            setState('error')
            setErrorCode(result.error.code)
            setSummary(null)
            return
          }
          setSummary(summarizeImageMetadata(result))
          setPngSummary(null)
          setPngData(result.png ?? null)
          setErrorCode(null)
          setState('ready')
          return
        }
        const result: PngMetadataResult = await processor!.pngMetadata!({ source })
        if (!guard.isCurrent(token)) return
        if (!result.ok) {
          setState('error')
          setErrorCode(result.error.code)
          setSummary(null)
          return
        }
        setPngSummary(summarizePngMetadata(result))
        setPngData(result)
        setSummary(null)
        setErrorCode(null)
        setState('ready')
      } catch {
        if (!guard.isCurrent(token)) return
        setState('error')
        setErrorCode('UNKNOWN')
      }
    })()
    return () => {
      guard.invalidate()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer.id, layer.assetId, assetSourceKey, processor])

  const crcValue = summary?.crcValid ?? pngSummary?.crcValid
  const diagnostics = summary?.diagnostics ?? []
  const exifRows = summary?.exifRows ?? []
  const visibleExifRows = exifRows.filter((row) => !row.pointer && !row.isUnknown)
  const unknownExifRows = exifRows.filter((row) => row.isUnknown)
  const jpegSegments = summary?.jpegSegments ?? []
  const pngRows = summary?.png ?? pngSummary

  function startEditing(): void {
    if (!pngData || !canWrite) return
    setDraftTexts(pngData.text.filter((entry) => entry.chunkType === 'tEXt').map((entry) => ({
      id: ++draftId.current,
      keyword: entry.keyword,
      text: entry.text,
      originalKeyword: entry.keyword,
      originalText: entry.text,
      removed: false,
    })))
    setDraftGamma(typeof pngData.gamma === 'number' ? String(pngData.gamma) : '')
    setDraftPhysX(pngData.phys ? String(pngData.phys.x) : '')
    setDraftPhysY(pngData.phys ? String(pngData.phys.y) : '')
    setDraftPhysUnit(pngData.phys?.unit === 1 ? 1 : 0)
    setWriteError(null)
    setEditing(true)
  }

  function cancelEditing(): void {
    setEditing(false)
    setWriteError(null)
  }

  function addTextRow(): void {
    setDraftTexts((rows) => [...rows, { id: ++draftId.current, keyword: '', text: '', removed: false }])
  }

  function removeTextRow(id: number): void {
    setDraftTexts((rows) => rows.map((row) => row.id === id ? { ...row, removed: true } : row))
  }

  async function saveEdits(): Promise<void> {
    if (!canWrite || !processor?.updatePngMetadata || saving) return
    const edits: PngMetadataTextEdit[] = []
    const fail = (code: string, message: string): void => setWriteError({ code, message })
    for (const row of draftTexts) {
      if (row.removed) {
        if (row.originalKeyword) edits.push({ op: 'remove', keyword: row.originalKeyword })
        continue
      }
      const keywordBytes = [...row.keyword].map((character) => character.codePointAt(0) ?? 0)
      if (row.keyword.length === 0 || keywordBytes.length > 79) return fail('INVALID_KEYWORD', t('panel.canvasforge.builtin.properties.imageMetadata.edit.invalidKeyword'))
      if (keywordBytes.some((code) => code === 0 || code > 0xFF)) return fail('INVALID_KEYWORD', t('panel.canvasforge.builtin.properties.imageMetadata.edit.invalidKeyword'))
      if ([...row.text].some((character) => (character.codePointAt(0) ?? 0) > 0xFF || character.codePointAt(0) === 0)) return fail('INVALID_TEXT', t('panel.canvasforge.builtin.properties.imageMetadata.edit.invalidText'))
      if (row.originalKeyword && row.originalKeyword !== row.keyword) edits.push({ op: 'remove', keyword: row.originalKeyword })
      if (!row.originalKeyword || row.originalText !== row.text || row.originalKeyword !== row.keyword) {
        edits.push({ op: 'set', keyword: row.keyword, text: row.text })
      }
    }
    const spec: { text: PngMetadataTextEdit[]; gamma?: number; phys?: { x: number; y: number; unit: 0 | 1 } } = { text: edits }
    if (draftGamma.trim() !== '') {
      const gamma = Number(draftGamma)
      if (!Number.isFinite(gamma) || gamma < 0.00001 || gamma > 1000) return fail('INVALID_VALUE', t('panel.canvasforge.builtin.properties.imageMetadata.edit.invalidGamma'))
      if (pngData?.gamma !== gamma) spec.gamma = gamma
    }
    if (draftPhysX.trim() !== '' || draftPhysY.trim() !== '') {
      const x = Number(draftPhysX)
      const y = Number(draftPhysY)
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x > 4294967295 || y > 4294967295) {
        return fail('INVALID_VALUE', t('panel.canvasforge.builtin.properties.imageMetadata.edit.invalidPhys'))
      }
      if (!pngData?.phys || pngData.phys.x !== x || pngData.phys.y !== y || pngData.phys.unit !== draftPhysUnit) {
        spec.phys = { x, y, unit: draftPhysUnit }
      }
    }
    if (spec.text.length === 0 && spec.gamma === undefined && spec.phys === undefined) {
      setEditing(false)
      return
    }
    setSaving(true)
    setWriteError(null)
    try {
      const resolved = await new AssetResolver().resolve(asset!)
      if (!resolved.blob) return fail('MISSING_ASSET', t('panel.canvasforge.builtin.properties.imageMetadata.edit.failed'))
      const result = await processor.updatePngMetadata({
        source: { blob: resolved.blob, width: asset!.width ?? 1, height: asset!.height ?? 1, mimeType: asset!.mimeType },
        edits: spec as PngMetadataWriteSpec,
      })
      if (!result.ok) return fail(result.error.code, result.error.message)
      if (!result.changed) {
        setEditing(false)
        return
      }
      const dataUrl = await blobToDataUrl(result.blob)
      const patchResult = createPngMetadataPatches(document, layer.id, dataUrl)
      if (!patchResult.applied) return fail(patchResult.reason.toUpperCase(), t('panel.canvasforge.builtin.properties.imageMetadata.edit.failed'))
      await applyPatches(patchResult.patches as never, 'Edit PNG metadata')
      setEditing(false)
    } catch (error) {
      fail('UNKNOWN', error instanceof Error ? error.message : t('panel.canvasforge.builtin.properties.imageMetadata.edit.failed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section
      className="canvasforge-properties-section canvasforge-png-metadata"
      data-canvasforge-region="png-metadata"
      data-canvasforge-image-metadata={summary ? `${summary.format}` : undefined}
      data-image-metadata-width={summary?.width}
      data-image-metadata-height={summary?.height}
      data-image-metadata-layer-size={`${Math.round(layer.size.width)}x${Math.round(layer.size.height)}`}
      data-png-metadata-state={state}
      data-png-metadata-crc={crcValue === undefined ? undefined : crcValue ? 'valid' : 'invalid'}
      data-png-metadata-error={state === 'error' ? errorCode ?? undefined : undefined}
      data-canvasforge-image-metadata-error={diagnostics[0]?.code ?? (state === 'error' ? errorCode ?? undefined : undefined)}
      data-canvasforge-metadata-error={writeError?.code}
    >
      <div className="canvasforge-png-metadata-heading">
        <h3 className="canvasforge-properties-section-title">{t('panel.canvasforge.builtin.properties.pngMetadata.title')}</h3>
        {state === 'ready' && (
          <button
            type="button"
            className="canvasforge-png-metadata-edit-button"
            data-canvasforge-metadata-action="edit"
            disabled={!canWrite || editing || saving}
            title={canWrite ? t('panel.canvasforge.builtin.properties.imageMetadata.edit.hint') : t('panel.canvasforge.builtin.properties.imageMetadata.edit.unavailable')}
            onClick={startEditing}
          >
            {t('panel.canvasforge.builtin.properties.imageMetadata.edit.edit')}
          </button>
        )}
      </div>
      {state === 'unavailable' && (
        <p className="canvasforge-placeholder-text" data-png-metadata-unavailable>
          {t('panel.canvasforge.builtin.properties.pngMetadata.unavailable')}
        </p>
      )}
      {state === 'loading' && <p className="canvasforge-placeholder-text">{t('panel.canvasforge.builtin.properties.pngMetadata.loading')}</p>}
      {state === 'error' && (
        <p className="canvasforge-selection-options-notice" role="alert" data-png-metadata-error={errorCode}>
          {t('panel.canvasforge.builtin.properties.pngMetadata.error')} — {errorCode}
        </p>
      )}
      {state === 'ready' && (summary || pngSummary) && (
        <div className="canvasforge-png-metadata-body">
          {summary && (
            <div className="canvasforge-png-metadata-row" data-image-metadata-format={summary.format}>
              <span>{t('panel.canvasforge.builtin.properties.imageMetadata.format')}</span>
              <code>{summary.format.toUpperCase()} · {summary.width} × {summary.height}</code>
            </div>
          )}
          <div className="canvasforge-png-metadata-row" data-image-metadata-layer-size-row>
            <span>{t('panel.canvasforge.builtin.properties.imageMetadata.layerSize')}</span>
            <code data-image-metadata-layer-size={`${Math.round(layer.size.width)}x${Math.round(layer.size.height)}`}>{Math.round(layer.size.width)} × {Math.round(layer.size.height)}</code>
          </div>
          {pngRows?.rows.map((row) => (
            <div className="canvasforge-png-metadata-row" key={row.id} data-png-metadata-row={row.id}>
              <span>{t(row.labelKey)}</span>
              <code>{row.value}</code>
            </div>
          ))}
          {pngRows?.textRows.map((row) => (
            <div className="canvasforge-png-metadata-row" key={row.id} data-png-metadata-text={row.value.split(':')[0]}>
              <span>{t(row.labelKey)}</span>
              <code>{row.value}</code>
            </div>
          ))}
          {pngRows && (
            <div className="canvasforge-png-metadata-row" data-png-metadata-chunks>
              <span>{t('panel.canvasforge.builtin.properties.pngMetadata.chunks')}</span>
              <code>{pngRows.chunkCrcRows.map((chunk) => `${chunk.type}:${chunk.valid ? 'ok' : 'bad'}`).join(' ')}</code>
            </div>
          )}
          {pngRows && pngRows.unknownChunks.length > 0 && (
            <div className="canvasforge-png-metadata-row" data-png-metadata-unknown={pngRows.unknownChunks.join(',')}>
              <span>{t('panel.canvasforge.builtin.properties.pngMetadata.unknown')}</span>
              <code>{pngRows.unknownChunks.join(', ')}</code>
            </div>
          )}
          {jpegSegments.length > 0 && (
            <div className="canvasforge-png-metadata-row" data-image-metadata-segments>
              <span>{t('panel.canvasforge.builtin.properties.imageMetadata.jpegSegments')}</span>
              <code>{jpegSegments.map((segment) => `${segment.marker}:${segment.code}`).join(' ')}</code>
            </div>
          )}
          {visibleExifRows.length > 0 || unknownExifRows.length > 0 ? (
            <div className="canvasforge-png-metadata-exif" data-image-metadata-exif>
              {(['ifd0', 'exif', 'gps'] as const).map((group) => {
                const rows = visibleExifRows.filter((row) => row.ifd === group)
                if (rows.length === 0) return null
                return (
                  <div key={group} className="canvasforge-png-metadata-ifd" data-exif-ifd={group}>
                    <h4>{t(`panel.canvasforge.builtin.properties.imageMetadata.ifd.${group}`)}</h4>
                    {rows.map((row) => (
                      <div className="canvasforge-png-metadata-row" key={`${group}-${row.tagHex}-${row.name}`} data-exif-tag={row.tagHex}>
                        <span>{row.labelKey ? t(row.labelKey) : `${row.name} ${row.tagHex}`}</span>
                        <code>{row.formatted}</code>
                      </div>
                    ))}
                  </div>
                )
              })}
              {unknownExifRows.length > 0 && (
                <details className="canvasforge-png-metadata-unknown" data-canvasforge-exif-unknown>
                  <summary>{t('panel.canvasforge.builtin.properties.imageMetadata.unknownTags', { count: unknownExifRows.length })}</summary>
                  {unknownExifRows.map((row) => (
                    <div className="canvasforge-png-metadata-row" key={`unknown-${row.ifd}-${row.tagHex}`} data-exif-unknown-tag={row.tagHex}>
                      <span>Tag {row.tagHex}</span>
                      <code>{row.formatted}</code>
                    </div>
                  ))}
                </details>
              )}
            </div>
          ) : (
            <p className="canvasforge-placeholder-text" data-image-metadata-exif-empty>
              {t('panel.canvasforge.builtin.properties.imageMetadata.exifEmpty')}
            </p>
          )}
          {diagnostics.length > 0 && (
            <p className="canvasforge-selection-options-notice" role="alert" data-image-metadata-diagnostic={diagnostics[0]?.code}>
              {t('panel.canvasforge.builtin.properties.imageMetadata.diagnostics')} — {diagnostics.map((diagnostic) => `${diagnostic.code}${diagnostic.ifd ? ` (${diagnostic.ifd})` : ''}`).join(', ')}
            </p>
          )}
          {editing && pngData && (
            <div className="canvasforge-png-metadata-editor" data-canvasforge-metadata-editor>
              {draftTexts.map((row, index) => (
                <div className="canvasforge-png-metadata-edit-row" key={row.id} data-canvasforge-metadata-text-row={index} hidden={row.removed}>
                  <input
                    aria-label={t('panel.canvasforge.builtin.properties.imageMetadata.edit.keyword')}
                    data-canvasforge-metadata-input="keyword"
                    value={row.keyword}
                    disabled={saving}
                    onChange={(event) => setDraftTexts((rows) => rows.map((item) => item.id === row.id ? { ...item, keyword: event.target.value } : item))}
                  />
                  <input
                    aria-label={t('panel.canvasforge.builtin.properties.imageMetadata.edit.value')}
                    data-canvasforge-metadata-input="text"
                    value={row.text}
                    disabled={saving}
                    onChange={(event) => setDraftTexts((rows) => rows.map((item) => item.id === row.id ? { ...item, text: event.target.value } : item))}
                  />
                  <button type="button" data-canvasforge-metadata-action={`remove-text:${row.originalKeyword ?? row.keyword}`} data-canvasforge-metadata-delete={row.originalKeyword ?? row.keyword} disabled={saving} onClick={() => removeTextRow(row.id)}>×</button>
                </div>
              ))}
              <button type="button" data-canvasforge-metadata-action="add-text" disabled={saving} onClick={addTextRow}>{t('panel.canvasforge.builtin.properties.imageMetadata.edit.addText')}</button>
              <label className="canvasforge-png-metadata-edit-row">
                <span>{t('panel.canvasforge.builtin.properties.pngMetadata.gamma')}</span>
                <input aria-label={t('panel.canvasforge.builtin.properties.imageMetadata.edit.gammaLabel')} data-canvasforge-metadata-input="gamma" value={draftGamma} disabled={saving} onChange={(event) => setDraftGamma(event.target.value)} />
              </label>
              <div className="canvasforge-png-metadata-edit-row">
                <input aria-label={t('panel.canvasforge.builtin.properties.imageMetadata.edit.physXLabel')} data-canvasforge-metadata-input="phys-x" value={draftPhysX} disabled={saving} onChange={(event) => setDraftPhysX(event.target.value)} />
                <input aria-label={t('panel.canvasforge.builtin.properties.imageMetadata.edit.physYLabel')} data-canvasforge-metadata-input="phys-y" value={draftPhysY} disabled={saving} onChange={(event) => setDraftPhysY(event.target.value)} />
                <select aria-label={t('panel.canvasforge.builtin.properties.imageMetadata.edit.physUnitLabel')} data-canvasforge-metadata-input="phys-unit" value={draftPhysUnit} disabled={saving} onChange={(event) => setDraftPhysUnit(event.target.value === '0' ? 0 : 1)}>
                  <option value="0">{t('panel.canvasforge.builtin.properties.imageMetadata.edit.unitUnknown')}</option>
                  <option value="1">{t('panel.canvasforge.builtin.properties.imageMetadata.edit.unitMeter')}</option>
                </select>
              </div>
              <div className="canvasforge-png-metadata-edit-actions">
                <button type="button" data-canvasforge-metadata-action="save" disabled={saving} onClick={() => { void saveEdits() }}>{saving ? t('panel.canvasforge.builtin.properties.imageMetadata.edit.saving') : t('panel.canvasforge.builtin.properties.imageMetadata.edit.save')}</button>
                <button type="button" data-canvasforge-metadata-action="cancel" disabled={saving} onClick={cancelEditing}>{t('panel.canvasforge.builtin.properties.imageMetadata.edit.cancel')}</button>
              </div>
            </div>
          )}
          {writeError && (
            <p className="canvasforge-selection-options-notice" role="alert" data-canvasforge-metadata-write-error={writeError.code}>
              {t('panel.canvasforge.builtin.properties.imageMetadata.edit.failed')} — {writeError.code}
              {writeError.message ? `: ${writeError.message}` : ''}
            </p>
          )}
        </div>
      )}
    </section>
  )
}


function ImageMetadataPanel(_: PanelProps): React.ReactNode {
  const { t } = useI18n()
  const { document, selection } = useEditor()
  const layer = selection[0] ? document.layers[selection[0]] : undefined
  if (!layer || layer.type !== 'image') {
    return (
      <div className="canvasforge-properties-panel" data-canvasforge-region="image-metadata-empty">
        <p className="canvasforge-placeholder-text">{t('panel.canvasforge.builtin.image-metadata.empty')}</p>
      </div>
    )
  }
  return (
    <div className="canvasforge-properties-panel" data-canvasforge-region="image-metadata-panel">
      <ImageMetadataContent layer={layer} />
    </div>
  )
}

export const imageMetadataPanelDefinition: PanelDefinition = {
  id: 'canvasforge.builtin.image-metadata',
  title: 'Image metadata',
  titleKey: 'panel.canvasforge.builtin.image-metadata.title',
  component: ImageMetadataPanel as ComponentType<PanelProps>,
  defaultDock: 'right-top',
  order: 10,
}

export const IMAGE_METADATA_PANEL_PLUGIN_ID = 'canvasforge.builtin.image-metadata-panel'

export function createImageMetadataPanelPlugin(): ReactEditorPlugin {
  return {
    id: IMAGE_METADATA_PANEL_PLUGIN_ID,
    version: '1.0.0',
    setup(context) {
      return context.registerPanel(imageMetadataPanelDefinition)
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
