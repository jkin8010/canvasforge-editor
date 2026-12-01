/**
 * Local Warp 的 Processor 桥接辅助（WARP-02）。
 *
 * 把 WARP-01 的 `LocalWarpDefinition` 翻译成 Rust `local_warp` 的 wire 形状，并把 Rust 的
 * 结构化响应/错误翻译回 TS 类型。**唯一职责是翻译**：不做几何计算（那在 `warp-geometry.ts`），
 * 也不发起请求（那在 Processor backend 里）。
 */

import type { LocalWarpDefinition } from '../../core/index.js'
import type {
  LocalWarpProcessorGrid,
  LocalWarpProcessorPoint,
} from '../../processor/local-warp-types.js'

/**
 * 把变形定义翻译成 Rust 侧网格请求。
 *
 * 坐标取**控制点当前坐标**（`position`），源坐标只用于定位单元；两者都必须是
 * 源资产像素坐标（`space: 'layer'`）。`document-selection` 空间需要调用方先换算，
 * 本函数不猜测文档 → 图层的变换。
 *
 * **维度语义换算（易错点）**：WARP-01 的 `columns` / `rows` 是**顶点数**（`cells + 1`），
 * 而 Rust `local_warp` 的 `columns` / `rows` 是**单元格数**，它期望
 * `(columns + 1) × (rows + 1)` 个顶点。此处必须减 1，否则 Rust 会以
 * `INVALID_GRID`（顶点数不匹配）拒绝整个请求。两边的行列号 `column`/`row` 都是
 * 0 起的顶点索引，含义一致，无需换算。
 */
export function buildWarpGridRequest(definition: LocalWarpDefinition): LocalWarpProcessorGrid {
  const points: LocalWarpProcessorPoint[] = definition.controlPoints.map((point) => ({
    column: point.column,
    row: point.row,
    sourceX: point.source.x,
    sourceY: point.source.y,
    currentX: point.position.x,
    currentY: point.position.y,
  }))
  return {
    columns: Math.max(1, definition.columns - 1),
    rows: Math.max(1, definition.rows - 1),
    points,
  }
}

/** Rust `local_warp_rgba` 的响应（已解码）。 */
export interface WarpRgbaResponse {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
}

/** Rust 侧返回的失败响应。 */
export interface WarpErrorResponse {
  readonly ok: false
  readonly error: { readonly code: string; readonly message?: string }
}

function toBytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/**
 * 解码 `local_warp_rgba` 的响应。
 *
 * 失败时抛出带 **Rust 原始错误码** 的 Error：UI 依据错误码给出分类提示，
 * 不允许把失败静默降级成"成功"，也不允许把错误码吞成一句通用文案。
 */
export function decodeWarpRgbaResponse(raw: string): WarpRgbaResponse {
  let parsed: { ok?: boolean; width?: unknown; height?: unknown; rgbaBase64?: unknown; error?: { code?: string; message?: string } }
  try {
    parsed = JSON.parse(raw) as typeof parsed
  } catch {
    throw new Error('[INVALID_RESPONSE] Rust local-warp returned invalid JSON.')
  }
  if (parsed.ok !== true) {
    const code = parsed.error?.code ?? 'WARP_FAILED'
    throw new Error(`[${code}] ${parsed.error?.message ?? 'Local warp failed.'}`)
  }
  if (typeof parsed.rgbaBase64 !== 'string'
    || !Number.isSafeInteger(parsed.width) || !Number.isSafeInteger(parsed.height)) {
    throw new Error('[INVALID_RESPONSE] Rust local-warp returned an incomplete payload.')
  }
  return {
    width: Number(parsed.width),
    height: Number(parsed.height),
    rgba: toBytes(parsed.rgbaBase64),
  }
}

/** Rust 错误码 → (稳定码, i18n key)。未知码回落到通用文案但保留原始码。 */
export interface DescribedWarpError {
  readonly code: string | null
  readonly noticeKey: string
}

const WARP_ERROR_KEYS: Readonly<Record<string, string>> = {
  INVALID_DOCUMENT: 'warp.error.invalidDocument',
  INVALID_GRID: 'warp.error.invalidGrid',
  GRID_OUT_OF_BOUNDS: 'warp.error.gridOutOfBounds',
  DEGENERATE_GRID: 'warp.error.degenerateGrid',
  MASK_MISMATCH: 'warp.error.maskMismatch',
  EMPTY_SELECTION: 'warp.error.emptySelection',
  UNSUPPORTED_OPERATION: 'warp.error.unsupportedOperation',
  EXPORT_FAILED: 'warp.error.exportFailed',
  WARP_FAILED: 'warp.error.failed',
}

/**
 * 把 Rust 错误码映射成 i18n key。
 *
 * 从 `[CODE] message` 形式的错误文本里提取码；提取不到就用通用失败文案，
 * 但**永远保留原文本里的码**，方便日志与用户反馈对齐。
 */
export function describeWarpError(codeOrMessage: string | null): DescribedWarpError {
  if (!codeOrMessage) return { code: null, noticeKey: 'warp.error.failed' }
  const match = /^\[([A-Z_]+)\]/.exec(codeOrMessage)
  const code = match?.[1] ?? (WARP_ERROR_KEYS[codeOrMessage] ? codeOrMessage : null)
  if (!code) return { code: null, noticeKey: 'warp.error.failed' }
  return { code, noticeKey: WARP_ERROR_KEYS[code] ?? 'warp.error.failed' }
}