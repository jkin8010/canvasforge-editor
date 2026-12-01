import { loadModelBytes } from './model-cache.js'
import type { SamAdapter } from './sam-provider.js'

/**
 * MobileSAM 的浏览器适配器。
 *
 * ## 模型 I/O（读自 AXERA-TECH/MobileSAM 的两份权重，不是照通用写法猜的）
 *
 * ```
 * encoder: input            f32[1,3,1024,1024] → output        f32[1,256,64,64]
 * decoder: image_embeddings f32[1,256,64,64]
 *          point_coords     f32[1,5,2]
 *          point_labels     f32[1,5]
 *          mask_input       f32[1,1,256,256]
 *          has_mask_input   f32[1]
 *          → iou_predictions f32[1,4], low_res_masks f32[1,4,256,256]
 * ```
 *
 * 固定 5 个提示槽、最多 4 个候选 mask——都是导出时定死的，不是运行时参数。
 */

/**
 * 权重地址。
 *
 * 默认读取部署根下的 `public/models/mobilesam`；宿主可以通过
 * `globalThis.__CANVASFORGE_SAM_MODEL_BASE__` 指向自己的静态资源目录
 * （模型权重不随包发布）。
 */
function modelBase(): string {
  const override = (globalThis as { __CANVASFORGE_SAM_MODEL_BASE__?: string }).__CANVASFORGE_SAM_MODEL_BASE__
  if (typeof override === 'string' && override.length > 0) return override.replace(/\/+$/, '')
  return '/models/mobilesam'
}

const ENCODER_FILE = 'mobilesam.encoder.onnx'
/*
 * 用**四候选**解码器（`iou_predictions` 有 4 个）。
 *
 * 单候选那份只会给出"点附近的那一块"；四候选里通常有一个是完整主体，
 * 按预测 IoU 取最好的那个，正是 SAM 原本的设计。
 */
const DECODER_FILE = 'mobile_sam.onnx'
/** onnxruntime-web 的 ESM 构建；与权重一样按需加载。 */
const ORT_URL = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/ort.webgpu.min.mjs'

/** SAM 的输入边长与掩膜分辨率（模型固定值）。 */
const INPUT_SIZE = 1024
const MASK_SIZE = 256
/**
 * 归一化参数来自权重包里的 `preprocessor_config.json`：
 * `do_rescale` 先除以 255，再按 ImageNet 均值/标准差归一化。
 * 与之前那份 AXERA 导出（直接对 0–255 做减法）不是一回事。
 */
const MEAN = [0.485, 0.456, 0.406] as const
const STD = [0.229, 0.224, 0.225] as const

// 只用到很少的 API，这里按需声明，避免把 onnxruntime-web 拉成编译期依赖。
interface OrtTensor {
  readonly data: Float32Array
  readonly dims: readonly number[]
}
interface OrtSession {
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensor>>
  release?(): Promise<void>
}
interface OrtModule {
  env: { wasm: { wasmPaths?: string } }
  Tensor: new (type: 'float32', data: Float32Array, dims: readonly number[]) => OrtTensor
  InferenceSession: { create(buffer: ArrayBuffer, options?: unknown): Promise<OrtSession> }
}

export interface MobileSamOptions {
  readonly encoderUrl?: string
  readonly decoderUrl?: string
  readonly onProgress?: (progress: { loaded: number; total: number }) => void
}

export function createMobileSamAdapter(options: MobileSamOptions = {}): SamAdapter {
  let ort: OrtModule | undefined
  let encoder: OrtSession | undefined
  let decoder: OrtSession | undefined
  let loading: Promise<void> | undefined

  const load = async (signal?: AbortSignal): Promise<void> => {
    /*
     * 用运行时求值的 import 加载 CDN 上的 ESM。
     *
     * 直接写 `import(url)` 会被 Turbopack 改写成自己的模块加载器调用，对远程 URL
     * 直接抛 `__turbopack_context__.x is not a function`。`new Function` 里的 import
     * 对打包器不可见，保持浏览器原生的动态导入语义。
     */
    const importModule = new Function('url', 'return import(url)') as (url: string) => Promise<unknown>
    const module = (await importModule(ORT_URL)) as OrtModule
    ort = module
    const [encoderBytes, decoderBytes] = await Promise.all([
      loadModelBytes({ url: options.encoderUrl ?? `${modelBase()}/${ENCODER_FILE}`, cacheKey: 'mobilesam-encoder-v1' }, { signal, onProgress: options.onProgress }),
      loadModelBytes({ url: options.decoderUrl ?? `${modelBase()}/${DECODER_FILE}`, cacheKey: 'mobilesam-decoder-v1' }, { signal, onProgress: options.onProgress }),
    ])
    encoder = await module.InferenceSession.create(encoderBytes, { executionProviders: ['webgpu', 'wasm'] })
    decoder = await module.InferenceSession.create(decoderBytes, { executionProviders: ['webgpu', 'wasm'] })
  }

  return {
    model: 'mobilesam-int8',
    async ready(signal) {
      if (encoder && decoder) return
      loading ??= load(signal).finally(() => { loading = undefined })
      await loading
    },
    async segment({ image, points }) {
      if (!ort || !encoder || !decoder) return undefined

      /*
       * 1) 等比缩放：长边到 1024，右下补零成正方形。
       *
       * 解码器的 `mask_input` 固定 256×256、嵌入固定 64×64，都要求正方形输入；
       * 只按"短边 1024"缩放会得到非方形嵌入，与解码器对不上。
       */
      const scale = INPUT_SIZE / Math.max(image.width, image.height)
      const scaledWidth = Math.round(image.width * scale)
      const scaledHeight = Math.round(image.height * scale)

      const canvas = globalThis.document.createElement('canvas')
      canvas.width = INPUT_SIZE
      canvas.height = INPUT_SIZE
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) return undefined
      const source = globalThis.document.createElement('canvas')
      source.width = image.width
      source.height = image.height
      const sourceContext = source.getContext('2d')
      if (!sourceContext) return undefined
      const pixels = sourceContext.createImageData(image.width, image.height)
      pixels.data.set(image.data)
      sourceContext.putImageData(pixels, 0, 0)
      context.drawImage(source, 0, 0, scaledWidth, scaledHeight)

      /*
       * 2) 归一化成 **NHWC**。
       *
       * 这份导出的编码器输入是 `input_image` (H, W, 3)、动态尺寸、无 batch 维，
       * 与常见 SAM demo 的 NCHW 固定 1024 不同——按旧写法会直接报维度错误。
       */
      const raw = context.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data
      const plane = INPUT_SIZE * INPUT_SIZE
      // 通道顺序按模型声明：`input_image` 是 (H, W, 3)。
      const tensor = new Float32Array(plane * 3)
      for (let index = 0; index < plane; index += 1) {
        for (let channel = 0; channel < 3; channel += 1) {
          const value = (raw[index * 4 + channel] ?? 0) / 255
          const normalized = (value - MEAN[channel]!) / STD[channel]!
          tensor[index * 3 + channel] = normalized
        }
      }

      const encoded = await encoder.run({
        input_image: new ort.Tensor('float32', tensor, [INPUT_SIZE, INPUT_SIZE, 3]),
      })
      const embeddings = encoded.image_embeddings
      if (!embeddings) return undefined

      /*
       * 打出模型真正收到的提示点，以及它在画面里的相对位置。
       * 判定"点没点中"时，这比看掩膜猜要直接得多。
       */

      // 3) 提示点换算到 1024 空间（无 padding 偏移，缩放即映射）。
      const coords = new Float32Array(points.length * 2)
      points.forEach((point, index) => {
        coords[index * 2] = point.x * scale
        coords[index * 2 + 1] = point.y * scale
      })
      const labels = new Float32Array(points.length).fill(1)

      const masks = await decoder.run({
        image_embeddings: embeddings,
        point_coords: new ort.Tensor('float32', coords, [1, points.length, 2]),
        point_labels: new ort.Tensor('float32', labels, [1, points.length]),
        mask_input: new ort.Tensor('float32', new Float32Array(MASK_SIZE * MASK_SIZE), [1, 1, MASK_SIZE, MASK_SIZE]),
        has_mask_input: new ort.Tensor('float32', new Float32Array([0]), [1]),
        /*
         * 这份解码器自己把 mask 缩放回原图尺寸（输出 `masks` 就是全分辨率），
         * 所以要告诉它原始尺寸——旧那份没有这个输入，掩膜得自己拉伸。
         */
        orig_im_size: new ort.Tensor('float32', new Float32Array([image.height, image.width]), [2]),
      })

      const iou = masks.iou_predictions
      const full = masks.masks
      if (!iou || !full) return undefined

      // 4) 取 IoU 最高的候选；`masks` 是 logits，sigmoid 后才是覆盖率。
      let best = 0
      for (let index = 1; index < iou.data.length; index += 1) {
        if ((iou.data[index] ?? 0) > (iou.data[best] ?? 0)) best = index
      }
      const pixelsPerMask = image.width * image.height
      const confidence = clamp01(iou.data[best] ?? 0)
      const offset = best * pixelsPerMask
      const coverage = new Uint8Array(pixelsPerMask)
      for (let index = 0; index < pixelsPerMask; index += 1) {
        const logit = full.data[offset + index] ?? 0
        coverage[index] = Math.round((1 / (1 + Math.exp(-logit))) * 255)
      }
      // 掩膜自身的包围盒：用来判断"掩膜偏移"还是"预览偏移"。
      let minX = image.width
      let minY = image.height
      let maxX = -1
      let maxY = -1
      for (let index = 0; index < pixelsPerMask; index += 1) {
        if ((coverage[index] ?? 0) < 128) continue
        const x = index % image.width
        const y = (index - x) / image.width
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
      return { coverage: { width: image.width, height: image.height, coverage }, confidence }
    },
  }
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}
