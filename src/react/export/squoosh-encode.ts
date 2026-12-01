import type { RgbaImage } from '../selection/selection-wand.js'

/**
 * Squoosh（@jsquash 浏览器封装）编码 JPEG / WebP。
 *
 * @jsquash 的 emscripten 模块在打包后会按 `import.meta.url` 去找 `.wasm`；
 * 我们通过 `?url` 显式导入并把 `locateFile` 指过去，避免 Vite 只打包 JS、
 * 运行时 404。
 */

/*
 * 直接用 `new URL(..., import.meta.url)` 引用仓库内的 wasm：
 * Vite / Next 会把它作为静态资源处理，tsc 产出的 dist 也能在 Node 里安全导入，
 * 不会像 `?url` 那样只在 Vite 下成立。
 */
const jpegWasmUrl = new URL('./squoosh/mozjpeg_enc.wasm', import.meta.url).href
const webpPlainWasmUrl = new URL('./squoosh/webp_enc.wasm', import.meta.url).href
const webpSimdWasmUrl = new URL('./squoosh/webp_enc_simd.wasm', import.meta.url).href

let jpegEncoder: Promise<(data: RgbaImage, quality?: number) => Promise<ArrayBuffer>> | undefined
let webpEncoder: Promise<(data: RgbaImage, quality?: number, lossless?: boolean) => Promise<ArrayBuffer>> | undefined

async function loadJpeg(): Promise<(data: RgbaImage, quality?: number) => Promise<ArrayBuffer>> {
  if (!jpegEncoder) {
    jpegEncoder = (async () => {
      const module = await import('@jsquash/jpeg/encode')
      await module.init(undefined, { locateFile: () => jpegWasmUrl })
      return (data: RgbaImage, quality = 90) => module.default(
        { data: data.data, width: data.width, height: data.height },
        { quality },
      )
    })()
  }
  return jpegEncoder
}

async function loadWebp(): Promise<(data: RgbaImage, quality?: number, lossless?: boolean) => Promise<ArrayBuffer>> {
  if (!webpEncoder) {
    webpEncoder = (async () => {
      const module = await import('@jsquash/webp/encode')
      await module.init(undefined, {
        locateFile: (path: string) => path.includes('simd') ? webpSimdWasmUrl : webpPlainWasmUrl,
      })
      return (data: RgbaImage, quality = 90, lossless = false) => module.default(
        { data: data.data, width: data.width, height: data.height },
        { quality, ...(lossless ? { lossless: 1 } : {}) },
      )
    })()
  }
  return webpEncoder
}

export async function encodeWithSquoosh(
  image: RgbaImage,
  format: 'image/jpeg' | 'image/webp',
  quality?: number,
  options: { lossless?: boolean } = {},
): Promise<Blob> {
  const encode = format === 'image/jpeg' ? await loadJpeg() : await loadWebp()
  const buffer = format === 'image/webp'
    ? await (encode as (data: RgbaImage, quality?: number, lossless?: boolean) => Promise<ArrayBuffer>)(image, quality, options.lossless)
    : await encode(image, quality)
  return new Blob([buffer], { type: format })
}
