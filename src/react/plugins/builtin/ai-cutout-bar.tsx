import { useEffect, useRef, useState } from 'react'

import type { ProcessorSource } from '../../../processor/index.js'
import type { AiCutoutCandidate, AiCutoutRequest, AiJobState } from '../../ai/provider.js'
import { AiCutoutJobService, INITIAL_AI_JOB_STATE } from '../../ai/ai-job-service.js'
import { aiCutoutRegistry, type AiCutoutRegistryLike } from '../../ai/registry.js'
import { buildAiCutoutRequest, isAiCutoutRequestCurrent } from '../../ai/request.js'
import { useI18n } from '../../../i18n/index.js'

/**
 * E3-AI-01：Mask Editor 的「AI 抠图」区。
 *
 * - Provider 从注册表动态列出；运行/取消/重试/接受/拒绝 + 状态行 + 候选预览；
 * - 候选只进预览 canvas，不写文档；接受时由调用方**一次性 applyPatches** 写回（一笔历史）；
 * - 文档/图层/scope revision 变化或关闭编辑器 ⇒ 在途 job 过期，迟到结果不交付；
 * - 不接受 UI 的文档对象作为真值：每次交付/接受前都重新读 props 校验。
 */
export interface AiCutoutBarProps {
  readonly documentId: string
  readonly layerId: string
  readonly maskRevision: string
  readonly scopeSessionRevision: number
  /** 图层原图（**真实模型要抠的像素**，不是 mask 画布）。 */
  readonly getSource: () => Promise<ProcessorSource | undefined>
  /** 图层原图资产 id（把 source 修订绑到具体资产，防止换图后接受旧结果）。 */
  readonly sourceAssetId?: string
  /** 当前 Mask Editor 蒙版（作为上下文/提示传给 Provider）。 */
  readonly getMaskSource: () => Promise<ProcessorSource | undefined>
  /** 调用方用 Mask Editor 子栈一次 applyPatches 写回；返回 false 表示复核失败未写入。 */
  readonly applyCandidate: (candidate: AiCutoutCandidate, shouldApply: () => boolean) => Promise<boolean>
  readonly resetKey: string
  readonly disabled?: boolean
  readonly registry?: AiCutoutRegistryLike
}

export function AiCutoutBar({
  documentId,
  layerId,
  maskRevision,
  scopeSessionRevision,
  getSource,
  sourceAssetId,
  getMaskSource,
  applyCandidate,
  resetKey,
  disabled,
  registry = aiCutoutRegistry,
}: AiCutoutBarProps): React.ReactNode {
  const { t } = useI18n()
  const propsRef = useRef({ documentId, layerId, maskRevision, scopeSessionRevision, getSource, sourceAssetId, getMaskSource, applyCandidate })
  propsRef.current = { documentId, layerId, maskRevision, scopeSessionRevision, getSource, sourceAssetId, getMaskSource, applyCandidate }

  const [providers, setProviders] = useState(() => registry.list())
  const [selectedId, setSelectedId] = useState(() => registry.getSelected()?.id ?? '')
  const [state, setState] = useState<AiJobState>(INITIAL_AI_JOB_STATE)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const serviceRef = useRef<AiCutoutJobService | null>(null)

  const isCurrent = (request: AiCutoutRequest): boolean => isAiCutoutRequestCurrent(request, propsRef.current)

  if (!serviceRef.current) {
    serviceRef.current = new AiCutoutJobService({
      registry,
      isRequestCurrent: (request) => isCurrent(request),
      commit: (candidate) => propsRef.current.applyCandidate(candidate, () => isCurrent(currentRequestRef.current!)),
      onStateChange: (next) => setState(next),
    })
  }
  // commit 复核需要拿到当前 job 的 request；由服务在 start 时写入（见下）。
  const currentRequestRef = useRef<AiCutoutRequest | undefined>(undefined)

  useEffect(() => {
    const unsubscribe = registry.subscribe(() => {
      setProviders(registry.list())
      setSelectedId((previous) => (previous && registry.isRegistered(previous) ? previous : (registry.getSelected()?.id ?? '')))
    })
    return unsubscribe
  }, [registry])

  useEffect(() => {
    // 图层/文档/scope revision 改变 ⇒ 在途 job 过期（迟到结果不提交、预览清除）。
    serviceRef.current?.expire('target-changed')
  }, [resetKey])

  useEffect(() => () => {
    serviceRef.current?.dispose()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    const candidate = state.candidate
    if (!canvas) return
    if (!candidate) {
      canvas.dataset.aiPreviewState = 'empty'
      return
    }
    let canceled = false
    void (async () => {
      try {
        const bitmap = await createImageBitmap(candidate.mask.blob)
        if (canceled) return
        canvas.width = Math.max(1, Math.round(candidate.mask.width))
        canvas.height = Math.max(1, Math.round(candidate.mask.height))
        const context = canvas.getContext('2d')
        if (!context) return
        context.clearRect(0, 0, canvas.width, canvas.height)
        context.drawImage(bitmap, 0, 0)
        canvas.dataset.aiPreviewState = 'ready'
      } catch {
        canvas.dataset.aiPreviewState = 'failed'
      }
    })()
    return () => { canceled = true }
  }, [state.candidate])

  const selectedProvider = providers.find((provider) => provider.id === selectedId)
  const providerKind = selectedProvider?.kind ?? 'unknown'
  const available = providers.length > 0
  const displayStatus = available ? state.status : 'unavailable'
  const running = state.status === 'running'
  const previewing = state.status === 'preview'
  const canAccept = previewing && Boolean(state.candidate) && !disabled
  const run = async (): Promise<void> => {
    if (!available) return
    const providerId = selectedId || registry.getSelected()?.id || ''
    if (!providerId) {
      serviceRef.current?.start(undefined, undefined)
      return
    }
    const target = propsRef.current
    // MATTING-AI-01：source = 图层原图（真实模型要抠的像素）；mask = 当前 Mask Editor 蒙版。
    const source = await target.getSource()
    if (!source) return
    const mask = await target.getMaskSource()
    // 读取期间目标已变化 ⇒ 不启动（避免为旧目标创建 job）。
    if (propsRef.current !== target) return
    const request = buildAiCutoutRequest({
      documentId: target.documentId,
      layerId: target.layerId,
      maskRevision: target.maskRevision,
      scopeSessionRevision: target.scopeSessionRevision,
      source,
      ...(target.sourceAssetId ? { sourceAssetId: target.sourceAssetId } : {}),
      ...(mask ? { mask } : {}),
      ...(registry.get(providerId)?.model ? { model: registry.get(providerId)!.model! } : {}),
    })
    currentRequestRef.current = request
    serviceRef.current?.start(request, providerId)
  }

  const selectProvider = (id: string): void => {
    if (!registry.select(id)) return
    setSelectedId(id)
  }

  return (
    <div
      className="canvasforge-ai-cutout-bar"
      data-canvasforge-region="ai-cutout-bar"
      data-mask-ai-available={available ? 'true' : 'false'}
      data-canvasforge-ai-provider-kind={providerKind}
    >
      <strong>{t('panel.canvasforge.builtin.layers.aiCutout.title')}</strong>
      <label className="canvasforge-selection-options-field">
        <span>{t('panel.canvasforge.builtin.layers.aiCutout.providerLabel')}</span>
        <select
          data-canvasforge-ai-provider
          aria-label={t('panel.canvasforge.builtin.layers.aiCutout.providerLabel')}
          value={selectedId}
          disabled={!available || disabled}
          onChange={(event) => selectProvider(event.target.value)}
        >
          {!available && <option value="">{t('panel.canvasforge.builtin.layers.aiCutout.noProvider')}</option>}
          {providers.map((provider) => (
            <option key={provider.id} value={provider.id} data-canvasforge-ai-provider-kind={provider.kind ?? 'unknown'}>{provider.label}</option>
          ))}
        </select>
      </label>
      <button type="button" data-canvasforge-ai-action="run" disabled={!available || disabled || running} onClick={() => { void run() }}>
        {t('panel.canvasforge.builtin.layers.aiCutout.run')}
      </button>
      <button type="button" data-canvasforge-ai-action="cancel" disabled={!available || disabled || (!running && !previewing)} onClick={() => serviceRef.current?.cancel()}>
        {t('panel.canvasforge.builtin.layers.aiCutout.cancel')}
      </button>
      <button type="button" data-canvasforge-ai-action="retry" disabled={!available || disabled || !['failed', 'cancelled', 'expired'].includes(state.status)} onClick={() => serviceRef.current?.retry()}>
        {t('panel.canvasforge.builtin.layers.aiCutout.retry')}
      </button>
      <button type="button" data-canvasforge-ai-action="accept" disabled={!canAccept} onClick={() => { void serviceRef.current?.accept() }}>
        {t('panel.canvasforge.builtin.layers.aiCutout.accept')}
      </button>
      <button type="button" data-canvasforge-ai-action="reject" disabled={!available || disabled || (!running && !previewing)} onClick={() => serviceRef.current?.reject()}>
        {t('panel.canvasforge.builtin.layers.aiCutout.reject')}
      </button>
      <span
        className="canvasforge-selection-options-notice"
        role={state.error ? 'alert' : 'status'}
        data-canvasforge-ai-state={displayStatus}
        data-canvasforge-ai-progress={Math.round(state.progress * 100)}
        data-canvasforge-ai-attempt={state.attempt}
        data-canvasforge-ai-error={state.error?.code}
        title={state.error?.message}
      >
        {t(`panel.canvasforge.builtin.layers.aiCutout.status.${displayStatus}`)}
        {running && ` ${Math.round(state.progress * 100)}%`}
        {state.error && ` — ${state.error.code}`}
      </span>
      <canvas className="canvasforge-ai-cutout-preview" data-canvasforge-ai-preview ref={canvasRef} />
      {!available && (
        <span className="canvasforge-selection-options-notice" role="status" data-canvasforge-ai-unavailable>
          {t('panel.canvasforge.builtin.layers.aiCutout.unavailable')}
        </span>
      )}
    </div>
  )
}
