import { useEffect, useRef, useState } from 'react'
import type { ImageProcessor, ProcessorSource } from '../../../processor/index.js'
import { useI18n } from '../../../i18n/index.js'
import {
  MaskFilterController,
  hasMaskFilterCapability,
  normalizeMaskFilterParameters,
  runMaskFilterApply,
  type MaskFilterKind,
} from './mask-filter.js'

/**
 * 调参基准（按图层缓存）。
 *
 * 放在模块级而不是组件 ref：写入蒙版会让宿主重渲染，滤镜面板会被重新挂载，
 * 组件内的 ref 随之归零。基准一丢，下一次调参就会从"已经糊过的蒙版"重新抓取，
 * 于是模糊只能累加、往回拖也不还原。
 */
const baselines = new Map<string, ProcessorSource>()

/** CUT-07-MASKFILTER-01：Mask Editor 中的模糊/锐化，直接作用于当前蒙版。 */
export interface MaskFilterBarProps {
  readonly processor: ImageProcessor | null | undefined
  /** 读取**原始 Mask**（当前 Mask Editor 渲染出的灰度 PNG）。 */
  readonly getMaskSource: () => Promise<ProcessorSource | undefined>
  /** 把结果写回当前 Mask（调用方保证一次 applyPatches = 一笔子历史）。 */
  readonly applyMaskResult: (blob: Blob, width: number, height: number, shouldApply: () => boolean) => Promise<boolean>
  /** 图层/文档/会话 revision；变化 ⇒ 丢弃在途结果。 */
  readonly resetKey: string
  readonly disabled?: boolean
}

/**
 * 蒙版滤镜：模糊 / 锐化，直接写回蒙版。
 *
 * ## 为什么没有 预览 / 应用 / 取消
 *
 * 这是滑块调参：调完就该看到结果。原来的三步流程让用户为一个可撤销的滑块操作
 * 按三次按钮，而蒙版编辑器本身已有 还原 / 不保存 —— 撤销路径是现成的。
 * 参数一变就直接写入蒙版，实时预览（开启时）立刻反映。
 *
 * 写入时机取**松手**而不是拖动中的每一次移动：每写一次就是一笔历史，
 * 连续写入会把历史刷满，也会让处理器排队。
 */
export function MaskFilterBar({ processor, getMaskSource, applyMaskResult, resetKey, disabled }: MaskFilterBarProps): React.ReactNode {
  const { t } = useI18n()
  const [kind, setKind] = useState<MaskFilterKind>('blur')
  const [radius, setRadius] = useState(8)
  const [amount, setAmount] = useState(1)
  const [busy, setBusy] = useState(false)
  const [noticeKey, setNoticeKey] = useState<string | null>(null)
  // FIX-MASKFILTER-RACE：目标/会话代次。异步读源与结果返回后都要复核，过期结果静默丢弃。
  const sessionRef = useRef(0)
  /*
   * 调整基准：第一次调参时抓取的蒙版。
   *
   * 每次都在"当前蒙版"上再算一次，等于把上一次的结果当作输入——模糊只能越来越糊，
   * 半径调大调小都在原地叠加，往回拖也不会变回去。所有结果都必须从同一份基准重算。
   */
  /** 同步的忙碌标记：state 更新有延迟，用它判断"真的在算"。 */
  const busyRef = useRef(false)
  /** 拖动中的合并定时器。 */
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 基准属于哪个图层。revision 会因自己的写入而变化，不能作为丢弃基准的依据。 */
  const baselineTargetRef = useRef<string | null>(null)
  const available = hasMaskFilterCapability(processor)

  /*
   * `resetKey` 是 `${layerId}:${revision}`，而 revision 会因为**滤镜自己的写入**递增。
   * 早先在这里无条件丢弃基准，于是每应用一次就把基准扔掉，下次又从已经处理过的
   * 蒙版重新抓取——模糊只能越叠越糊，半径拖回 0 也回不去。
   *
   * 只有真正换了图层才该丢弃基准；revision 变化只需让在途结果作废。
   */
  const targetKey = resetKey.slice(0, resetKey.indexOf(':') === -1 ? undefined : resetKey.indexOf(':'))
  useEffect(() => {
    sessionRef.current += 1
    setBusy(false)
    setNoticeKey(null)
    if (baselineTargetRef.current !== targetKey) {
      // 换了图层：旧图层的基准不再适用。
      if (baselineTargetRef.current) baselines.delete(baselineTargetRef.current)
      baselineTargetRef.current = targetKey
    }
  }, [resetKey, targetKey])

  const run = async (next: { kind?: MaskFilterKind; radius?: number; amount?: number } = {}): Promise<void> => {
    // eslint-disable-next-line no-console
    console.debug('[mask-filter] run', JSON.stringify(next), 'available', available, 'disabled', disabled, 'processor', Boolean(processor), 'busy', busyRef.current, 'target', targetKey)
    if (!available || disabled || !processor) return
    /*
     * 不排队。
     *
     * 排队意味着"上一次算完才轮到下一次"，而一次滤镜要几百毫秒：拖动滑杆时会攒下
     * 一串过期值，最后一个还会在**还原之后**才执行——画面于是显示旧值，滑杆却已经
     * 归零。这里改成让新请求直接抢占：每次调用都推进 session，旧请求的结果在返回时
     * 被 session 守卫丢弃，不会写回蒙版。
     */
    busyRef.current = true
    const appliedKind = next.kind ?? kind
    const appliedRadius = next.radius ?? radius
    // 半径 0 的模糊等于不处理：直接回到基准，而不是再算一次 blur(0)。
    const baselineForTarget = targetKey ? baselines.get(targetKey) : undefined
    if (appliedKind === 'blur' && appliedRadius <= 0 && baselineForTarget) {
      const baseline = baselineForTarget
      const session = ++sessionRef.current
      setBusy(true)
      try {
        const outcome = await runMaskFilterApply({
          session,
          currentSession: () => sessionRef.current,
          apply: (shouldApply) => applyMaskResult(baseline.blob, baseline.width, baseline.height, shouldApply),
          reset: () => setNoticeKey(null),
        })
        if (outcome === 'failed') setNoticeKey('panel.canvasforge.builtin.layers.maskFilter.failed')
      } finally {
        if (session === sessionRef.current) setBusy(false)
        busyRef.current = false
      }
      return
    }
    const appliedAmount = next.amount ?? amount
    const session = ++sessionRef.current
    setBusy(true)
    setNoticeKey(null)
    try {
      if (!targetKey) return
      if (!baselines.has(targetKey)) {
        const captured = await getMaskSource()
        if (!captured || session !== sessionRef.current) return
        baselines.set(targetKey, captured)
      }
      const source = baselines.get(targetKey)!
      const controller = new MaskFilterController(processor)
      const status = await controller.beginFrom(Promise.resolve(source))
      if (session !== sessionRef.current) return
      if (status !== 'ready') {
        setNoticeKey('panel.canvasforge.builtin.layers.maskFilter.missing')
        return
      }
      const normalized = normalizeMaskFilterParameters(appliedKind, { radiusPx: appliedRadius, amount: appliedAmount })
      const preview = await controller.preview(appliedKind, normalized)
      // eslint-disable-next-line no-console
      console.debug('[mask-filter] preview', Boolean(preview), 'session', session, 'current', sessionRef.current)
      if (!preview || session !== sessionRef.current) return
      // `applyMaskResult` 在**实际写入前**调用 shouldApply()：期间换目标/revision ⇒ 不写回。
      const outcome = await runMaskFilterApply({
        session,
        currentSession: () => sessionRef.current,
        apply: (shouldApply) => applyMaskResult(preview.result.blob, preview.result.width, preview.result.height, shouldApply),
        reset: () => setNoticeKey(null),
      })
      // eslint-disable-next-line no-console
      console.debug('[mask-filter] apply outcome', outcome)
      if (outcome === 'failed') setNoticeKey('panel.canvasforge.builtin.layers.maskFilter.failed')
    } catch {
      if (session !== sessionRef.current) return
      setNoticeKey('panel.canvasforge.builtin.layers.maskFilter.failed')
    } finally {
      if (session === sessionRef.current) setBusy(false)
    }
  }

  /**
   * 拖动中也要看到变化。
   *
   * 只在松手时提交的话，拖动全程画面静止——用户看到的是"调了没反应"。
   * 用 120ms 防抖合并连续移动：既跟手，又不会把历史刷成几十条。
   */
  const scheduleRun = (next: { radius?: number; amount?: number }): void => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null
      void run(next)
    }, 120)
  }

  useEffect(() => () => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
  }, [])

  /** 还原到调参前的蒙版。 */
  const restore = async (): Promise<void> => {
    const baseline = targetKey ? baselines.get(targetKey) : undefined
    if (!baseline) return
    const session = ++sessionRef.current
    setBusy(true)
    busyRef.current = true
    try {
      const outcome = await runMaskFilterApply({
        session,
        currentSession: () => sessionRef.current,
        apply: (shouldApply) => applyMaskResult(baseline.blob, baseline.width, baseline.height, shouldApply),
        reset: () => setNoticeKey(null),
      })
      if (outcome !== 'failed' && targetKey) baselines.delete(targetKey)
      else setNoticeKey('panel.canvasforge.builtin.layers.maskFilter.failed')
    } finally {
      if (session === sessionRef.current) setBusy(false)
      /*
       * 必须清掉忙标志。
       *
       * 还原时如果上一次计算还在跑，busyRef 会停在 true；之后所有滑杆调整都会被
       * 当成"忙"塞进队列，而队列再没人消费——表现为还原之后滑杆彻底失去作用。
       */
      busyRef.current = false
    }
  }

  return (
    <div className="canvasforge-mask-filter-bar" data-canvasforge-region="mask-filter-bar" data-mask-filter-available={available ? 'true' : 'false'}>
      <span className="canvasforge-properties-section-title">{t('panel.canvasforge.builtin.layers.maskFilter.title')}</span>

      <span className="canvasforge-segment" role="radiogroup" aria-label={t('panel.canvasforge.builtin.layers.maskFilter.title')}>
        {(['blur', 'sharpen'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={kind === mode}
            data-active={kind === mode}
            data-canvasforge-mask-filter-mode={mode}
            disabled={!available || disabled || busy}
            onClick={() => {
              setKind(mode)
              void run({ kind: mode })
            }}
          >
            {t(`panel.canvasforge.builtin.layers.maskFilter.${mode}`)}
          </button>
        ))}
      </span>

      <label className="canvasforge-brush-slider">
        <span>{t('panel.canvasforge.builtin.layers.maskFilter.radius')}</span>
        <input
          type="range"
          min={0}
          max={64}
          step={1}
          value={radius}
          data-canvasforge-mask-filter-field="radius"
          disabled={!available || disabled || busy}
          onChange={(event) => {
            const value = Number(event.target.value)
            setRadius(value)
            scheduleRun({ radius: value })
          }}
          onPointerUp={() => void run()}
          onKeyUp={() => void run()}
          onBlur={() => void run()}
        />
        <output>{radius}</output>
        <button
          type="button"
          className="canvasforge-icon-button"
          data-canvasforge-mask-filter-restore
          aria-label={t('panel.canvasforge.builtin.layers.maskFilter.restore')}
          title={t('panel.canvasforge.builtin.layers.maskFilter.restore')}
          disabled={!available || disabled || busy}
          onClick={() => { void restore() }}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 4H1.5V2.5" />
            <path d="M1.8 4a4.2 4.2 0 1 1 .3 4.3" />
          </svg>
        </button>
      </label>

      {kind === 'sharpen' && (
        <label className="canvasforge-brush-slider">
          <span>{t('panel.canvasforge.builtin.layers.maskFilter.amount')}</span>
          <input
            type="range"
            min={0}
            max={3}
            step={0.1}
            value={amount}
            data-canvasforge-mask-filter-field="amount"
            disabled={!available || disabled || busy}
            onChange={(event) => {
              const value = Number(event.target.value)
              setAmount(value)
              scheduleRun({ amount: value })
            }}
            onPointerUp={() => void run()}
            onKeyUp={() => void run()}
            onBlur={() => void run()}
          />
          <output>{amount}</output>
        </label>
      )}

      {!available && (
        <span className="canvasforge-selection-options-notice" role="status" data-canvasforge-mask-filter-unavailable>
          {t('panel.canvasforge.builtin.layers.maskFilter.unavailable')}
        </span>
      )}
      {noticeKey && (
        <span className="canvasforge-selection-options-notice" role="alert" data-canvasforge-mask-filter-notice>
          {t(noticeKey)}
        </span>
      )}
    </div>
  )
}
