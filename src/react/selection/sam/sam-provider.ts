import type {
  ObjectSelectionCandidate,
  ObjectSelectionProvider,
  ObjectSelectionRequest,
  ObjectSelectionResult,
} from '../object-selection.js'
import type { SelectionRaster } from '../../../core/selection/selection-coverage.js'

/**
 * 浏览器端抠图（SAM 系）的接入层。
 *
 * ## 为什么分成 adapter
 *
 * 模型权重的输入输出签名取决于**具体那份 ONNX**：编码器要不要 padding 到 1024、
 * 输入名是 `image` 还是 `input`、解码器要几个张量、输出是 logits 还是概率——
 * 各家导出都不一样。把这些假设写进 provider，换一份权重就全废。
 *
 * 所以这里只定义**契约**：给一张图和一个提示点，返回覆盖率。
 * 具体的预处理与张量搬运放在 adapter 里，由权重决定。
 */
export interface SamAdapter {
  /** 供 UI 显示的模型标识（例如 `mobilesam-int8`）。 */
  readonly model: string
  /** 加载权重、建立会话；可重复调用，内部应复用。 */
  ready(signal?: AbortSignal): Promise<void>
  /** 点选一个对象，返回文档空间覆盖率。 */
  segment(input: {
    readonly image: ObjectSelectionRequest['image']
    /** 一个或多个前景点；框选以两个对角点表达范围。 */
    readonly points: readonly { readonly x: number; readonly y: number }[]
    readonly signal: AbortSignal
  }): Promise<{ coverage: SelectionRaster; confidence: number } | undefined>
}

export const SAM_PROVIDER_ID = 'canvasforge.sam'

/**
 * 用给定 adapter 构造一个对象选择 provider。
 *
 * adapter 为空时 provider 仍然存在，但 `supports` 返回 false ——
 * 参数面板据此不展示它，而不是展示一个点了没反应的功能。
 */
export function createSamObjectSelectionProvider(adapter: SamAdapter | null): ObjectSelectionProvider {
  return {
    id: SAM_PROVIDER_ID,
    label: 'AI 抠图',
    supports() {
      return adapter !== null
    },
    async select(request, signal): Promise<ObjectSelectionResult> {
      if (!adapter) {
        return { ok: false, failure: { kind: 'unavailable', message: '抠图模型未加载' } }
      }
      /*
       * 点选给一个点，框选给**两个对角点**。
       *
       * 这份解码器只有 point_coords/point_labels 入口，没有 box embedding。
       * 早先我把框压成中心一个点，结果模型去分割了中心附近的小对象（标签、文字），
       * 而不是框住的整体——两个对角点能表达"这块范围"，更接近框选的本意。
       */
      /*
       * 框取**中心点**。
       *
       * 试过用两个对角点表达框，结果 positiveRatio 0.99 —— 模型把"两个角都是主体"
       * 理解成整幅画面，候选覆盖 99%。这份解码器没有 box embedding，
       * 只能用点近似；一个中心点比两个角点更接近"框住的东西"。
       */
      const points = request.prompt.kind === 'points'
        ? request.prompt.points
        : request.prompt.kind === 'point'
          ? [request.prompt.point]
          : [{ x: request.prompt.box.x + request.prompt.box.width / 2, y: request.prompt.box.y + request.prompt.box.height / 2 }]
      try {
        await adapter.ready(signal)
        const result = await adapter.segment({ image: request.image, points, signal })
        if (!result) {
          return { ok: false, failure: { kind: 'failed', message: '没有识别到对象' } }
        }
        const candidate: ObjectSelectionCandidate = {
          coverage: result.coverage,
          confidence: result.confidence,
          source: { providerId: SAM_PROVIDER_ID, model: adapter.model, revision: request.revision },
        }
        return { ok: true, candidate }
      } catch (cause) {
        // eslint-disable-next-line no-console
        console.warn('[sam] failed', cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause))
        if (signal.aborted) {
          return { ok: false, failure: { kind: 'cancelled', message: '已取消' } }
        }
        return {
          ok: false,
          failure: { kind: 'failed', message: cause instanceof Error ? cause.message : String(cause) },
        }
      }
    },
  }
}
