/**
 * E6.2b（TS 半）：16 位 PNG 解码结果的类型与解析。
 *
 * Rust 侧 `decode_png16_json` 返回 JSON，样本以 u16 **小端**字节流的 base64 承载。
 * 本模块只做解析与校验，不加载 wasm，因此可脱离处理器单测。
 *
 * 错误一律结构化返回，不抛异常——调用方（导入流程/UI）需要能区分「不支持」与「文件坏了」。
 */

import type { ProcessorSource } from './types.js'

export interface Png16Image {
  readonly width: number
  readonly height: number
  readonly channels: 3 | 4
  readonly bitDepth: 16
  /** 逐行、逐像素、逐通道线性排列的样本。 */
  readonly samples: Uint16Array
}

export type Png16ErrorCode =
  | 'INVALID_SIGNATURE'
  | 'INVALID_IHDR'
  | 'UNSUPPORTED_BIT_DEPTH'
  | 'UNSUPPORTED_COLOR_TYPE'
  | 'INFLATE_FAILED'
  | 'LENGTH_MISMATCH'
  | 'INVALID_FILTER'
  | 'INVALID_JSON'
  /** 后端未提供 16 位解码能力（例如未注入 Rust/WASM processor）。 */
  | 'UNSUPPORTED_BACKEND'

export interface Png16DecodeInput {
  readonly source: ProcessorSource
}

import type { DownconvertRecord, DownconvertToneMap } from '../core/color/downconvert.js'

/** 降位深选项：与 `downconvertPng16` 对齐。 */
export interface Png16DownconvertOptions {
  readonly toneMap?: DownconvertToneMap
  readonly exposure?: number
}

/** 成功降为 8 位 RGBA 的结果；失败沿用 `Png16DecodeResult` 的错误分支。 */
export interface Png16Rgba8Result {
  readonly ok: true
  readonly width: number
  readonly height: number
  readonly rgba8: Uint8ClampedArray
  readonly record: DownconvertRecord
}

export type Png16DecodeResult =
  | { readonly ok: true; readonly image: Png16Image }
  | { readonly ok: false; readonly code: Png16ErrorCode; readonly message: string }

interface RawSuccess {
  readonly ok: true
  readonly width: number
  readonly height: number
  readonly channels: number
  readonly bitDepth: number
  readonly samplesBase64: string
}

interface RawFailure {
  readonly ok: false
  readonly code?: string
  readonly message?: string
}

const KNOWN_CODES: ReadonlySet<string> = new Set<string>([
  'INVALID_SIGNATURE',
  'INVALID_IHDR',
  'UNSUPPORTED_BIT_DEPTH',
  'UNSUPPORTED_COLOR_TYPE',
  'INFLATE_FAILED',
  'LENGTH_MISMATCH',
  'INVALID_FILTER',
])

function normalizeCode(code: string | undefined): Png16ErrorCode {
  return code && KNOWN_CODES.has(code) ? (code as Png16ErrorCode) : 'INVALID_JSON'
}

/** base64 -> u16 小端数组。 */
export function decodeSamplesBase64(base64: string): Uint16Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  const count = Math.floor(bytes.length / 2)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const samples = new Uint16Array(count)
  for (let index = 0; index < count; index += 1) {
    samples[index] = view.getUint16(index * 2, true)
  }
  return samples
}

/** 解析 Rust 返回的 JSON；结构不合法按 INVALID_JSON 处理。 */
export function parsePng16Json(json: string): Png16DecodeResult {
  let raw: RawSuccess | RawFailure
  try {
    raw = JSON.parse(json) as RawSuccess | RawFailure
  } catch {
    return { ok: false, code: 'INVALID_JSON', message: 'Rust 返回的不是合法 JSON' }
  }

  if (!raw || typeof raw !== 'object' || !('ok' in raw)) {
    return { ok: false, code: 'INVALID_JSON', message: 'Rust 返回缺少 ok 字段' }
  }

  if (raw.ok === false) {
    return {
      ok: false,
      code: normalizeCode(raw.code),
      message: raw.message ?? '解码失败',
    }
  }

  const success = raw as RawSuccess
  if (
    typeof success.width !== 'number' ||
    typeof success.height !== 'number' ||
    (success.channels !== 3 && success.channels !== 4) ||
    success.bitDepth !== 16 ||
    typeof success.samplesBase64 !== 'string'
  ) {
    return { ok: false, code: 'INVALID_JSON', message: '字段缺失或取值不合法' }
  }

  const samples = decodeSamplesBase64(success.samplesBase64)
  const expected = success.width * success.height * success.channels
  if (samples.length !== expected) {
    return {
      ok: false,
      code: 'INVALID_JSON',
      message: '样本数量与尺寸不符：期望 ' + expected + '，实际 ' + samples.length,
    }
  }

  return {
    ok: true,
    image: {
      width: success.width,
      height: success.height,
      channels: success.channels,
      bitDepth: 16,
      samples,
    },
  }
}
