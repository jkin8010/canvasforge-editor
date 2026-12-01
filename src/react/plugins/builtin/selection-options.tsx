import { useMemo, useState } from 'react'

import { useEditor } from '../../editor/editor-context.js'
import { useI18n } from '../../../i18n/index.js'
import { useSelectionDraft } from '../../selection/use-selection-draft.js'
import { coveragePixelBounds } from '../../selection/selection-overlay-geometry.js'
import { DEFAULT_SELECTION_REFINEMENT } from '../../../core/selection/index.js'
import type { SelectionOperation } from '../../../core/selection/index.js'

const OPERATIONS: readonly SelectionOperation[] = ['replace', 'add', 'subtract', 'intersect']

/** CUT-05：Provider 置信度阈值（与 `object-selection.ts` 保持一致；此处只做展示）。 */

function objectStatusKey(status: string): string {
  if (status === 'low-confidence') return 'lowConfidence'
  if (status === 'running' || status === 'ready' || status === 'idle' || status === 'failed'
    || status === 'cancelled' || status === 'expired' || status === 'unavailable') return status
  return 'idle'
}

/**
 * Selection 工具的参数入口（SEL-DOC-01）。
 *
 * 选区是**文档级**的：在整张画布任意位置拖拽即可（不要求先选中图层），
 * 覆盖度栅格 = 文档尺寸（1 文档像素 = 1 栅格像素）。
 * 这里可调 `operation`（replace/add/subtract/intersect）与 `expand/feather`；
 * 它们只是**预览参数**（draft 重算），只有 Confirm 才写一笔主 History（文档级选区资产）。
 */
export function SelectionToolOptions(_: { toolId: string }): React.ReactNode {
  const { t } = useI18n()
  const { selection, document, selectionDraft, marqueeShape, setMarqueeShape, selectionNoticeKey, processor, editTarget, selectionMode, setSelectionMode, wandOptions, setWandOptions, objectSelectionProviders, objectSelection, objectSelectionActions, confirmedSelection, pixelSelection, selectionRefineSession, beginSelectionRefine } = useEditor()
  const draft = useSelectionDraft()
  const [sourceMode, setSourceMode] = useState<'luminance' | 'alpha'>('luminance')
  // 来源图层：mask 目标必须是有蒙版的图层；content 目标只要有图像图层即可（未选中时取最上层）。
  const hasImageLayer = useMemo(() => Object.values(document.layers).some((layer) => layer.type === 'image'), [document.layers])
  const sourceAvailable = hasImageLayer
  const refinement = selectionDraft.refinement ?? DEFAULT_SELECTION_REFINEMENT
  const active = selectionDraft.status === 'preview'
  const layerSelected = selection.length === 1
  // SEL-STALE-01：只有"当前 token 的新鲜结果、且没有在飞计算"才允许确认；
  // 参数变化（stale）或计算失败（failed）时保留上一帧显示，但 Confirm 必须禁用。
  const coverageFresh = selectionDraft.coverageValidity === 'fresh'
    && selectionDraft.coverageToken === selectionDraft.computeToken
  // 空覆盖度（例如对空 base 做 Subtract）即使"新鲜"也不得确认：确认空选区没有意义，
  // 也会让用户误以为产生了一笔有效历史。
  const coverageHasPixels = useMemo(
    () => (selectionDraft.coverage ? coveragePixelBounds(selectionDraft.coverage) !== undefined : false),
    [selectionDraft.coverage],
  )
  const confirmDisabled = !active || !coverageHasPixels || selectionDraft.pending || !coverageFresh
  const refineLayer = useMemo(() => {
    const candidates = [editTarget?.layerId, ...selection].filter((id): id is string => typeof id === 'string')
    return candidates.map((id) => document.layers[id]).find((layer) => layer?.type === 'image' && !layer.locked)
  }, [document.layers, editTarget?.layerId, selection])
  const canRefineSelection = Boolean(confirmedSelection && refineLayer && !selectionRefineSession)
  const coverageHash = useMemo(() => {
    const coverage = confirmedSelection?.coverage
    if (!coverage) return ''
    let hash = 2166136261
    for (let index = 0; index < coverage.coverage.length; index += 1) {
      hash ^= coverage.coverage[index]!
      hash = Math.imul(hash, 16777619)
    }
    return (hash >>> 0).toString(16)
  }, [confirmedSelection])

  return (
    <div
      className="canvasforge-selection-options"
      data-canvasforge-region="selection-options"
      data-canvasforge-selection-scope={editTarget?.kind === 'mask' ? 'mask' : 'document'}
      data-canvasforge-selection-asset-id={pixelSelection?.definition?.kind === 'raster' ? pixelSelection.definition.assetId : ''}
      data-canvasforge-selection-refine-available={canRefineSelection ? 'true' : 'false'}
      data-canvasforge-selection-coverage-hash={coverageHash}
    >
      {/*
        FIX2：两列布局。左侧内容列独立横向滚动，右侧操作组固定不滚动。
        这样"Confirm/Cancel 免滚动可见"（用户拍板）与"模式按钮不被覆盖"同时成立：
        两列在 flex 里各占自己的位置，永不重叠；内容再长也只是在自己的滚动区里被裁。
      */}
      <div className="canvasforge-selection-options-body" data-canvasforge-selection-body>
      {/*
        模式是互斥单选，六个短标签并列成 segment：
        一次看全，当前模式不必展开下拉就能读到。
      */}
      <div className="canvasforge-segment" role="radiogroup" aria-label={t('tool.canvasforge.builtin.selection.mode.label')}>
        {(['marquee', 'freehand', 'polygonal', 'magnetic', 'wand', 'object'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            data-canvasforge-selection-mode={mode}
            role="radio"
            aria-checked={selectionMode === mode}
            data-active={selectionMode === mode}
            onClick={() => setSelectionMode(mode)}
          >
            {t(`tool.canvasforge.builtin.selection.mode.${mode}`)}
          </button>
        ))}
      </div>
      <span className="canvasforge-selection-options-scope" data-canvasforge-region="selection-scope">
        {t(editTarget?.kind === 'mask'
          ? 'panel.canvasforge.builtin.layers.editMaskTarget'
          : 'panel.canvasforge.builtin.layers.editContentTarget')}
      </span>
      {selectionMode === 'marquee' && (
      <div className="canvasforge-segment" role="radiogroup" aria-label={t('tool.canvasforge.builtin.selection.shape.label')}>
        {(['rectangle', 'ellipse'] as const).map((shape) => (
          <button
            key={shape}
            type="button"
            data-canvasforge-marquee-shape={shape}
            role="radio"
            aria-checked={marqueeShape === shape}
            data-active={marqueeShape === shape}
            onClick={() => setMarqueeShape(shape)}
          >
            {t(`tool.canvasforge.builtin.selection.shape.${shape}`)}
          </button>
        ))}
      </div>
      )}
      {selectionMode === 'wand' && (
        <div className="canvasforge-selection-options-group" role="group" aria-label={t('tool.canvasforge.builtin.selection.wand.label')}>
          <label className="canvasforge-selection-options-field">
            <span>{t('tool.canvasforge.builtin.selection.wand.tolerance')}</span>
            <input
              type="number"
              min={0}
              max={255}
              step={1}
              value={wandOptions.tolerance}
              aria-label={t('tool.canvasforge.builtin.selection.wand.tolerance')}
              data-canvasforge-wand-tolerance
              onChange={(event) => setWandOptions({ ...wandOptions, tolerance: Math.max(0, Math.min(255, Number(event.target.value))) })}
            />
          </label>
          <label className="canvasforge-selection-options-field">
            <span>{t('tool.canvasforge.builtin.selection.wand.sample')}</span>
            <select
              aria-label={t('tool.canvasforge.builtin.selection.wand.sample')}
              data-canvasforge-wand-sample={wandOptions.sample}
              value={wandOptions.sample}
              onChange={(event) => setWandOptions({ ...wandOptions, sample: event.target.value === '3x3' ? '3x3' : event.target.value === '5x5' ? '5x5' : 'point' })}
            >
              <option value="point">{t('tool.canvasforge.builtin.selection.wand.samplePoint')}</option>
              <option value="3x3">{t('tool.canvasforge.builtin.selection.wand.sample3x3')}</option>
              <option value="5x5">{t('tool.canvasforge.builtin.selection.wand.sample5x5')}</option>
            </select>
          </label>
          <label className="canvasforge-selection-options-field">
            <span>{t('tool.canvasforge.builtin.selection.wand.source')}</span>
            <select
              aria-label={t('tool.canvasforge.builtin.selection.wand.source')}
              data-canvasforge-wand-source={wandOptions.source}
              value={wandOptions.source}
              onChange={(event) => setWandOptions({ ...wandOptions, source: event.target.value === 'this-layer' ? 'this-layer' : 'all-layers' })}
            >
              <option value="this-layer">{t('tool.canvasforge.builtin.selection.wand.sourceThis')}</option>
              <option value="all-layers">{t('tool.canvasforge.builtin.selection.wand.sourceAll')}</option>
            </select>
          </label>
          <label className="canvasforge-selection-options-field">
            <input
              type="checkbox"
              checked={wandOptions.contiguous}
              data-canvasforge-wand-contiguous
              aria-label={t('tool.canvasforge.builtin.selection.wand.contiguous')}
              onChange={(event) => setWandOptions({ ...wandOptions, contiguous: event.target.checked })}
            />
            <span>{t('tool.canvasforge.builtin.selection.wand.contiguous')}</span>
          </label>
          <label className="canvasforge-selection-options-field">
            <input
              type="checkbox"
              checked={wandOptions.antiAlias}
              data-canvasforge-wand-antialias
              aria-label={t('tool.canvasforge.builtin.selection.wand.antiAlias')}
              onChange={(event) => setWandOptions({ ...wandOptions, antiAlias: event.target.checked })}
            />
            <span>{t('tool.canvasforge.builtin.selection.wand.antiAlias')}</span>
          </label>
        </div>
      )}
      <div className="canvasforge-segment" role="radiogroup" aria-label={t('tool.canvasforge.builtin.selection.operation.label')}>
        {OPERATIONS.map((operation) => (
          <button
            key={operation}
            type="button"
            data-canvasforge-selection-operation={operation}
            role="radio"
            aria-checked={selectionDraft.operation === operation}
            data-active={selectionDraft.operation === operation}
            onClick={() => draft.setOperation(operation)}
          >
            {t(`tool.canvasforge.builtin.selection.operation.${operation}`)}
          </button>
        ))}
      </div>
      <label className="canvasforge-selection-options-field">
        <span>{t('tool.canvasforge.builtin.selection.expand')}</span>
        <input
          type="number"
          step={1}
          min={-32}
          max={32}
          value={refinement.expandPx}
          aria-label={t('tool.canvasforge.builtin.selection.expand')}
          onChange={(event) => draft.setRefinement({ expandPx: Number(event.target.value) })}
        />
      </label>
      <label className="canvasforge-selection-options-field">
        <span>{t('tool.canvasforge.builtin.selection.feather')}</span>
        <input
          type="number"
          step={1}
          min={0}
          max={64}
          value={refinement.featherPx}
          aria-label={t('tool.canvasforge.builtin.selection.feather')}
          onChange={(event) => draft.setRefinement({ featherPx: Number(event.target.value) })}
        />
      </label>
      <label className="canvasforge-selection-options-field">
        <span>{t('tool.canvasforge.builtin.selection.source')}</span>
        <select
          aria-label={t('tool.canvasforge.builtin.selection.source')}
          data-canvasforge-selection-source={sourceMode}
          value={sourceMode}
          onChange={(event) => setSourceMode(event.target.value === 'alpha' ? 'alpha' : 'luminance')}
        >
          <option value="luminance">{t('tool.canvasforge.builtin.selection.sourceLuminance')}</option>
          <option value="alpha">{t('tool.canvasforge.builtin.selection.sourceAlpha')}</option>
        </select>
      </label>
      {selectionNoticeKey && (
        <span className="canvasforge-selection-options-notice" role="alert" data-canvasforge-region="selection-notice">
          {t(selectionNoticeKey)}
        </span>
      )}
      {!processor && (
        <span className="canvasforge-selection-options-notice" role="status" data-canvasforge-selection-processor-missing>
          {t('tool.canvasforge.builtin.selection.processorRequired')}
        </span>
      )}
      <span className="canvasforge-selection-options-hint">
        {t(selectionMode === 'freehand'
          ? 'tool.canvasforge.builtin.selection.hintFreehand'
          : selectionMode === 'polygonal'
            ? 'tool.canvasforge.builtin.selection.hintPolygonal'
            : selectionMode === 'magnetic'
              ? 'tool.canvasforge.builtin.selection.hintMagnetic'
              : selectionMode === 'wand'
              ? 'tool.canvasforge.builtin.selection.hintWand'
              : 'tool.canvasforge.builtin.selection.hint')}
      </span>
      {selectionMode === 'object' && (
        <div className="canvasforge-selection-options-group" role="group" aria-label={t('tool.canvasforge.builtin.selection.object.status')} data-canvasforge-object-options>
          <label className="canvasforge-selection-options-field">
            <span>{t('tool.canvasforge.builtin.selection.object.provider')}</span>
            <select
              aria-label={t('tool.canvasforge.builtin.selection.object.provider')}
              data-canvasforge-object-provider
              value={objectSelection.providerId ?? ''}
              disabled={objectSelectionProviders.length === 0}
              onChange={(event) => objectSelectionActions.setProviderId(event.target.value)}
            >
              {objectSelectionProviders.length === 0 && <option value="">{t('tool.canvasforge.builtin.selection.object.unavailable')}</option>}
              {objectSelectionProviders.map((provider) => (
                <option key={provider.id} value={provider.id}>{provider.label}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            data-canvasforge-object-action="select-subject"
            disabled={objectSelectionProviders.length === 0 || objectSelection.status === 'running'}
            onClick={() => objectSelectionActions.run({
              kind: 'box',
              box: { x: 0, y: 0, width: document.canvas.width, height: document.canvas.height },
            })}
          >
            {t('tool.canvasforge.builtin.selection.object.selectSubject')}
          </button>
          <label className="canvasforge-selection-options-field">
            <span>{t('tool.canvasforge.builtin.selection.object.prompt')}</span>
            <select
              aria-label={t('tool.canvasforge.builtin.selection.object.prompt')}
              data-canvasforge-object-prompt={objectSelection.prompt}
              value={objectSelection.prompt}
              onChange={(event) => objectSelectionActions.setPrompt(event.target.value === 'box' ? 'box' : 'point')}
            >
              <option value="point">{t('tool.canvasforge.builtin.selection.object.promptPoint')}</option>
              <option value="box">{t('tool.canvasforge.builtin.selection.object.promptBox')}</option>
            </select>
          </label>
          <label className="canvasforge-selection-options-field">
            <span>{t('tool.canvasforge.builtin.selection.object.threshold')}</span>
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              aria-label={t('tool.canvasforge.builtin.selection.object.threshold')}
              data-canvasforge-object-threshold
              data-object-threshold={Math.round(objectSelection.confidenceThreshold * 100)}
              value={Math.round(objectSelection.confidenceThreshold * 100)}
              onChange={(event) => {
                const percent = Number(event.currentTarget.value)
                if (Number.isFinite(percent)) objectSelectionActions.setConfidenceThreshold(percent / 100)
              }}
            />
            <span>%</span>
          </label>
          <p
            className="canvasforge-selection-options-notice"
            role="status"
            aria-live="polite"
            data-canvasforge-object-status
            data-object-state={objectSelection.status}
            data-object-confidence={objectSelection.confidence ?? ''}
            data-object-model={objectSelection.model ?? ''}
          >
            {t(`tool.canvasforge.builtin.selection.object.${objectStatusKey(objectSelection.status)}`)}
            {objectSelection.confidence !== undefined ? ` · ${Math.round(objectSelection.confidence * 100)}%` : ''}
            {objectSelection.model ? ` · ${objectSelection.model}` : ''}
            {/*
              失败时附上原因。
              只显示"对象选择失败"时，用户（和我们）都无法区分是模型没加载、没识别到对象，
              还是请求被判过期——排障只能靠猜。
            */}
            {objectSelection.message ? ` · ${objectSelection.message}` : ''}
          </p>
        </div>
      )}
      </div>
      <div className="canvasforge-selection-options-actions">
        <button
          type="button"
          data-canvasforge-selection-action="generate"
          disabled={!sourceAvailable}
          onClick={() => { void draft.computeFromSource(sourceMode).then((ok) => ok ? draft.confirm() : undefined) }}
        >
          {t('tool.canvasforge.builtin.selection.generate')}
        </button>
        <button
          type="button"
          data-canvasforge-selection-action="refine-edge"
          disabled={!canRefineSelection}
          title={t('tool.canvasforge.builtin.selection.refine.hint')}
          onClick={() => { beginSelectionRefine() }}
        >
          {t('tool.canvasforge.builtin.selection.refine.button')}
        </button>
      </div>
      {active && selectionDraft.coverageValidity === 'failed' && (
        <p
          className="canvasforge-selection-options-error"
          role="status"
          aria-live="polite"
          data-canvasforge-selection-status="failed"
        >
          {t('tool.canvasforge.builtin.selection.computeFailed')}
        </p>
      )}
    </div>
  )
}
