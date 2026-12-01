import { useMemo, useState } from 'react'
import type { EditorDiagnostic } from '../src/react/types.js'
import { BASE_LOCALE_BUNDLES, useI18n } from '../src/i18n/index.js'
import { playgroundScenarios, type PlaygroundScenarioId } from './editor-fixtures.js'
import type { PlaygroundRuntimeStatus } from './processor-status.js'

export interface PlaygroundLabProps {
  scenario: PlaygroundScenarioId
  /**
   * F3：底栏状态来自 `selectRuntimeStatus()` —— `wasm` 只在"已请求但尚无成功操作"时出现，
   * 一旦处理器成功完成过一次真实操作就推进到 `wasmReady`（已就绪）。
   */
  runtimeStatus: PlaygroundRuntimeStatus
  /** 是否有处理器被装配（`wasm` / `none`）：决定底栏是否提示"预览仍可用"。 */
  processorKind: 'wasm' | 'none'
  diagnostic?: EditorDiagnostic
  /** HDR-16BIT-01：原始 16-bit 资产已保留，画布/导出为 SDR 8-bit。 */
  hdrNotice?: string
  onScenarioChange(scenario: PlaygroundScenarioId): void
  onImportPng(file: File): Promise<void>
  onReset(): void
}

/** 语言切换入口的候选项：直接取语言包自带的 `label`（'简体中文' / 'English'），不重复维护一份语言名。 */
const LOCALE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = BASE_LOCALE_BUNDLES.map((bundle) => ({
  value: bundle.locale,
  label: bundle.label,
}))

/**
 * Playground 的语言切换入口（规范 §5）。
 *
 * 它是**宿主**侧的入口：只把选择回传给宿主，由宿主经 `I18nProvider`/`EditorWorkspace` 的
 * `locale` prop（宿主注入）生效——**不**调用 `setLocale(persist)`，因此绝不写
 * `canvasforge.editor.locale` 用户偏好；`?locale=` 走的也是同一条只读注入路径。
 * 它是规范 §5 要求的**验证入口**，不是产品级语言菜单：语言入口与持久化策略属宿主责任，
 * 契约见 `src/i18n/README.md` §5。
 * 入口刻意放在实验室之外的引擎横幅里，避免与实验室内的场景下拉抢同名 role（既有端到端定位器
 * 依赖 `lab.getByRole('combobox')` 唯一命中场景下拉）。
 */
export function PlaygroundLocalePicker({
  locale,
  onLocaleChange,
}: {
  locale: string
  onLocaleChange(locale: string): void
}): React.ReactNode {
  const { t } = useI18n()
  const label = t('editor.playground.localeLabel')
  return (
    <label className="canvasforge-playground-field canvasforge-playground-locale">
      <span>{label}</span>
      <select aria-label={label} value={locale} onChange={(event) => onLocaleChange(event.target.value)}>
        {LOCALE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  )
}

export function PlaygroundLab({
  scenario,
  runtimeStatus,
  processorKind,
  diagnostic,
  hdrNotice,
  onScenarioChange,
  onImportPng,
  onReset,
}: PlaygroundLabProps): React.ReactNode {
  const { t } = useI18n()
  const [comparison, setComparison] = useState<'source' | 'mask' | 'result'>('source')
  const [importState, setImportState] = useState<'idle' | 'loading' | 'error'>('idle')
  const [importError, setImportError] = useState('')
  const current = useMemo(
    () => playgroundScenarios.find((item) => item.id === scenario) ?? playgroundScenarios[0]!,
    [scenario],
  )
  const scenarioLabel = t(current.labelKey)
  const preview = comparison === 'source'
    ? current.sourcePreview
    : comparison === 'mask' ? current.maskPreview : current.resultPreview

  return (
    <aside className="canvasforge-playground-lab" data-canvasforge-region="playground-lab">
      <div className="canvasforge-playground-lab-heading">
        <div>
          <strong>{t('editor.playground.title')}</strong>
          <span>{t(current.descriptionKey)}</span>
        </div>
        <button type="button" onClick={onReset}>{t('editor.playground.reset')}</button>
      </div>
      <label className="canvasforge-playground-field">
        <span>{t('editor.playground.scenarioLabel')}</span>
        <select value={scenario} onChange={(event) => onScenarioChange(event.target.value as PlaygroundScenarioId)}>
          {playgroundScenarios.map((item) => <option key={item.id} value={item.id}>{t(item.labelKey)}</option>)}
        </select>
      </label>
      <label className="canvasforge-playground-field">
        <span>{t('editor.playground.importLabel')}</span>
        <input
          type="file"
          data-canvasforge-import-image
          accept="image/png,image/jpeg,.png,.jpg,.jpeg"
          disabled={importState === 'loading'}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (!file) return
            setImportState('loading')
            setImportError('')
            void onImportPng(file).then(
              () => setImportState('idle'),
              (error: unknown) => {
                setImportError(error instanceof Error ? error.message : t('editor.playground.importFailed'))
                setImportState('error')
              },
            )
          }}
        />
      </label>
      <label className="canvasforge-playground-field">
        <span>{t('editor.playground.importVideoLabel')}</span>
        <input
          type="file"
          data-canvasforge-import-video
          accept="video/mp4,.mp4"
          disabled={processorKind !== 'wasm'}
          title={processorKind !== 'wasm' ? t('editor.playground.importVideoUnavailable') : undefined}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) window.dispatchEvent(new CustomEvent('canvasforge:import-video', { detail: file }))
          }}
        />
      </label>
      {importState === 'loading' && <div className="canvasforge-playground-runtime" role="status">{t('editor.playground.importing')}</div>}
      {importError && <div className="canvasforge-playground-error" role="alert">{importError}</div>}
      {hdrNotice && <div className="canvasforge-playground-runtime" role="status" data-canvasforge-hdr-notice>{hdrNotice}</div>}
      <div className="canvasforge-playground-comparison" role="group" aria-label={t('editor.playground.comparisonLabel')}>
        {(['source', 'mask', 'result'] as const).map((kind) => (
          <button key={kind} type="button" aria-pressed={comparison === kind} onClick={() => setComparison(kind)}>
            {t(`editor.playground.comparison.${kind}`)}
          </button>
        ))}
      </div>
      <div className="canvasforge-playground-preview" data-canvasforge-region="fixture-preview">
        <img src={preview} alt={t('editor.playground.previewAlt', { scenario: scenarioLabel, comparison: t(`editor.playground.comparison.${comparison}`) })} />
      </div>
      {/* F3：状态文案严格按三态取 key ——
          `wasm`（已请求、未确认）/ `wasmReady`（已就绪，处理器已成功过一次真实操作）/ `unavailable`。
          "已就绪"分支绝不再出现 loading/unavailable 字样。`data-canvasforge-runtime-status` 让验收与
          E2E 能直接按**状态**断言，而不是按文案措辞。 */}
      <div
        className={`canvasforge-playground-runtime canvasforge-playground-runtime-${runtimeStatus}`}
        data-canvasforge-runtime-status={runtimeStatus}
        data-canvasforge-runtime-processor={processorKind}
        role="status"
      >
        {runtimeStatus === 'ready' && t('editor.playground.runtime.ready')}
        {runtimeStatus === 'wasm' && t('editor.playground.runtime.wasm')}
        {runtimeStatus === 'wasmReady' && t('editor.playground.runtime.wasmReady')}
        {runtimeStatus === 'unavailable' && t('editor.playground.runtime.unavailable')}
      </div>
      {diagnostic && (
        <div className="canvasforge-playground-error" role="alert">
          {diagnostic.message}
        </div>
      )}
    </aside>
  )
}
