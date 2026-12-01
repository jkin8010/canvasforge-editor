import { useI18n } from '../../i18n/index.js'
import {
  classifyProcessorError,
  processorErrorKey,
  type ClassifiedProcessorError,
  type ProcessorErrorCode,
} from '../../processor/error-codes.js'

/**
 * 面板级（非处理器错误码）的本地化提示载体。
 *
 * 为什么需要与处理器错误码分开：像 P2-1 的「仍有未完成的画布交互」是**面板自己的状态冲突**，
 * 不是处理器失败；它带自己的 i18n key，不进 `PROCESSOR_ERROR_CODES` 那套可枚举 code。
 * 两者只是共用同一个呈现组件，不共用 code 体系。
 */
export class LocalizedPanelError extends Error {
  readonly i18nKey: string

  constructor(i18nKey: string) {
    super(i18nKey)
    this.name = 'LocalizedPanelError'
    this.i18nKey = i18nKey
  }
}

/**
 * 错误提示的统一状态：要么是稳定处理器错误码，要么是面板级 key。
 * `detail` 是原始内部消息链，只用于次要展示与诊断。
 */
export interface ProcessorErrorNoticeState {
  readonly code?: ProcessorErrorCode
  readonly params?: Readonly<Record<string, string>>
  readonly messageKey?: string
  readonly detail?: string
}

/** 把任意抛出物转成统一提示状态（code 归类见 `classifyProcessorError`，面板级 key 见 `LocalizedPanelError`）。 */
export function processorErrorNotice(error: unknown): ProcessorErrorNoticeState {
  if (error instanceof LocalizedPanelError) return { messageKey: error.i18nKey }
  const classified: ClassifiedProcessorError = classifyProcessorError(error)
  return { code: classified.code, params: classified.params, detail: classified.detail }
}

/** 在已归类的处理器错误上叠加面板级主文案（例如"遮罩已写入，但预览刷新失败"）。 */
export function withPanelMessage(
  notice: ProcessorErrorNoticeState,
  messageKey: string,
): ProcessorErrorNoticeState {
  return { ...notice, messageKey }
}

export interface ProcessorErrorNoticeProps {
  notice: ProcessorErrorNoticeState
  /** 追加的容器 class（例如画布浮层用的 `canvasforge-canvas-error`）。 */
  className?: string
  /** 给出时渲染关闭按钮；面板内联提示不传。 */
  onDismiss?(): void
}

/**
 * 处理器/面板错误的**唯一**呈现组件（canvas 浮层、Masks 面板、Channels 面板共用）。
 *
 * - 主文案：`t(key)`，key 来自稳定 code（或面板级 key）；
 * - 原始英文内部消息：只放进折叠的"详情"，**不是**主文案（诊断/工单需要时展开即可）；
 * - `data-canvasforge-error-code`：让测试、日志与支持流程拿到**稳定 code**（而不是匹配英文文案）。
 */
/**
 * 错误的**内容**部分（主文案 + 折叠详情），不含容器。
 *
 * 为什么单独导出：Mask Editor 的页脚是一个**双用途**容器（无错误时是 `role="status"` 的状态行、
 * 有错误时是 `role="alert"`），容器语义由调用方拥有，但主文案/详情必须与其它三处**共用同一套逻辑**。
 */
export function ProcessorErrorContent({ notice }: { notice: ProcessorErrorNoticeState }): React.ReactNode {
  const { t } = useI18n()
  const message = notice.messageKey
    ? t(notice.messageKey)
    : t(processorErrorKey(notice.code ?? 'unknown', notice.params), notice.params)
  return (
    <>
      <p className="canvasforge-processor-error-message">{message}</p>
      {notice.detail && (
        <details className="canvasforge-processor-error-detail">
          <summary>{t('editor.processorError.detailLabel')}</summary>
          <span>{notice.detail}</span>
        </details>
      )}
    </>
  )
}

/**
 * 处理器/面板错误的**唯一**呈现组件（canvas 浮层、Masks 面板、Channels 面板共用）。
 *
 * - 主文案：`t(key)`，key 来自稳定 code（或面板级 key）；
 * - 原始英文内部消息：只放进折叠的"详情"，**不是**主文案（诊断/工单需要时展开即可）；
 * - `data-canvasforge-error-code`：让测试、日志与支持流程拿到**稳定 code**（而不是匹配英文文案）。
 */
export function ProcessorErrorNotice({ notice, className, onDismiss }: ProcessorErrorNoticeProps): React.ReactNode {
  const { t } = useI18n()
  return (
    <div
      className={className ? `canvasforge-processor-error ${className}` : 'canvasforge-processor-error'}
      role="alert"
      data-canvasforge-error-code={notice.code ?? 'panel'}
    >
      <ProcessorErrorContent notice={notice} />
      {onDismiss && (
        <button type="button" onClick={onDismiss}>{t('editor.app.dismiss')}</button>
      )}
    </div>
  )
}
