/**
 * MCP-SRV-01 / M7：文档渲染桥。
 *
 * 职责单一：把文档摘要翻译成 Rust 渲染器的请求，拿回 PNG。
 *
 * 为什么在 Node 里直接加载 wasm 而不是走 worker：
 * MCP 服务端本身就是 Node 进程，没有浏览器 worker；而 wasm 的 web target
 * 可以在 Node 里用 `init(wasmBytes)` 初始化（已实测通过）。
 * 懒加载 + 单例：只在第一次真正出图时付初始化成本。
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export interface RenderLayerSpec {
  /** 图层类型；缺省按 image 处理。 */
  readonly type?: 'image' | 'shape' | 'text'
  readonly pngBase64?: string
  readonly x: number
  readonly y: number
  readonly width?: number
  readonly height?: number
  readonly opacity?: number
  readonly visible?: boolean
  /** shape：rectangle / ellipse。 */
  readonly kind?: string
  readonly cornerRadius?: number
  readonly fill?: readonly [number, number, number, number]
  readonly stroke?: readonly [number, number, number, number]
  readonly strokeWidth?: number
  /** text 图层字段。 */
  readonly text?: string
  readonly fontSize?: number
  readonly lineHeight?: number
  readonly align?: string
  /** 字体字节（base64，TTF/OTF）；渲染器不内嵌字体，必须由调用方提供。 */
  readonly fontBase64?: string
}

export interface RenderRequestSpec {
  readonly width: number
  readonly height: number
  readonly background?: readonly [number, number, number, number]
  readonly layers: readonly RenderLayerSpec[]
}

export type RenderErrorCode =
  | 'INVALID_REQUEST'
  | 'UNSUPPORTED_LAYER'
  | 'DECODE_FAILED'
  | 'ENCODE_FAILED'
  | 'SIZE_MISMATCH'
  | 'RENDERER_UNAVAILABLE'

export type RenderResult =
  | { readonly ok: true; readonly pngBase64: string }
  | { readonly ok: false; readonly code: RenderErrorCode; readonly message: string }

interface RendererModule {
  default: (moduleOrPath?: unknown) => Promise<unknown>
  render_document_json?: (requestJson: string) => string
  export_gif_document_json?: (requestJson: string) => string
}

const KNOWN_CODES: ReadonlySet<string> = new Set<string>([
  'INVALID_REQUEST',
  'UNSUPPORTED_LAYER',
  'DECODE_FAILED',
  'ENCODE_FAILED',
  'SIZE_MISMATCH',
])

let rendererPromise: Promise<RendererModule> | undefined

/** 定位 wasm 产物目录；允许用 `EDITOR_WASM_DIR` 覆盖。 */
function generatedDir(): string {
  const override = process.env.EDITOR_WASM_DIR
  if (override) return override
  // dist/mcp/render.js -> 包根 -> experiments/rust-wasm-image-processor/generated
  const here = fileURLToPath(new URL('.', import.meta.url))
  return join(here, '..', '..', 'experiments', 'rust-wasm-image-processor', 'generated')
}

export async function loadRenderer(): Promise<RendererModule> {
  if (!rendererPromise) {
    rendererPromise = (async () => {
      const dir = generatedDir()
      const moduleUrl = pathToFileURL(join(dir, 'rust_wasm_processor.js')).href
      const module = (await import(moduleUrl)) as RendererModule
      const wasmBytes = await readFile(join(dir, 'rust_wasm_processor_bg.wasm'))
      await module.default(wasmBytes)
      if (!module.render_document_json) {
        throw new Error('RENDERER_UNAVAILABLE: wasm 产物缺少 render_document_json 导出')
      }
      return module
    })()
    rendererPromise.catch(() => {
      // 加载失败不缓存，允许下次重试（例如产物稍后才构建）。
      rendererPromise = undefined
    })
  }
  return await rendererPromise
}

/** 渲染文档为 PNG。失败一律结构化返回，不抛异常。 */
export interface GifFrameSpec {
  readonly pngBase64: string
  readonly delayMs?: number
}

export interface GifExportOptions {
  /** 是否无限循环，默认 true。 */
  readonly repeat?: boolean
  /** 调色板量化速度档位 1..=30，越大越快但颜色越差，默认 10。 */
  readonly quality?: number
}

export type GifExportResult =
  | { readonly ok: true; readonly gifBase64: string; readonly frameCount: number; readonly byteSize: number }
  | { readonly ok: false; readonly code: RenderErrorCode; readonly message: string }

/**
 * 把若干帧 PNG 合成为 GIF。
 *
 * 为什么要 GIF：APNG 兼容面窄，很多 IM 与看图工具不认。GIF 有 256 色与 1 位透明的固有限制，
 * 转换是有损的——这一点在 docs/mcp.md 里写明，不当作等价替换。
 */
export async function exportGifFromFrames(
  frames: readonly GifFrameSpec[],
  options: GifExportOptions = {},
): Promise<GifExportResult> {
  let module: RendererModule
  try {
    module = await loadRenderer()
  } catch (error) {
    return { ok: false, code: 'RENDERER_UNAVAILABLE', message: (error as Error).message }
  }

  const encode = module.export_gif_document_json
  if (!encode) {
    return { ok: false, code: 'RENDERER_UNAVAILABLE', message: 'GIF 导出不可用（wasm 产物缺少导出）' }
  }

  let raw: string
  try {
    raw = encode(
      JSON.stringify({
        frames,
        repeat: options.repeat ?? true,
        ...(options.quality === undefined ? {} : { quality: options.quality }),
      }),
    )
  } catch (error) {
    return { ok: false, code: 'ENCODE_FAILED', message: (error as Error).message }
  }

  let parsed: { ok?: boolean; gifBase64?: string; frameCount?: number; byteSize?: number; code?: string; message?: string }
  try {
    parsed = JSON.parse(raw) as typeof parsed
  } catch {
    return { ok: false, code: 'ENCODE_FAILED', message: 'Rust 返回的不是合法 JSON' }
  }

  if (parsed.ok === true && typeof parsed.gifBase64 === 'string') {
    return {
      ok: true,
      gifBase64: parsed.gifBase64,
      frameCount: parsed.frameCount ?? frames.length,
      byteSize: parsed.byteSize ?? 0,
    }
  }

  const code = parsed.code && KNOWN_CODES.has(parsed.code) ? (parsed.code as RenderErrorCode) : 'ENCODE_FAILED'
  return { ok: false, code, message: parsed.message ?? 'GIF 导出失败' }
}

export async function renderDocumentToPng(request: RenderRequestSpec): Promise<RenderResult> {
  let module: RendererModule
  try {
    module = await loadRenderer()
  } catch (error) {
    return { ok: false, code: 'RENDERER_UNAVAILABLE', message: (error as Error).message }
  }

  const render = module.render_document_json
  if (!render) {
    return { ok: false, code: 'RENDERER_UNAVAILABLE', message: '渲染导出不可用' }
  }

  let raw: string
  try {
    raw = render(JSON.stringify(request))
  } catch (error) {
    return { ok: false, code: 'ENCODE_FAILED', message: (error as Error).message }
  }

  let parsed: { ok?: boolean; pngBase64?: string; code?: string; message?: string }
  try {
    parsed = JSON.parse(raw) as typeof parsed
  } catch {
    return { ok: false, code: 'ENCODE_FAILED', message: 'Rust 返回的不是合法 JSON' }
  }

  if (parsed.ok === true && typeof parsed.pngBase64 === 'string') {
    return { ok: true, pngBase64: parsed.pngBase64 }
  }

  const code = parsed.code && KNOWN_CODES.has(parsed.code) ? (parsed.code as RenderErrorCode) : 'ENCODE_FAILED'
  return { ok: false, code, message: parsed.message ?? '渲染失败' }
}
