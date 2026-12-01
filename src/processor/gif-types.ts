/**
 * M8：多帧 GIF 导出的公开类型。
 *
 * 单独成文件而不是塞进 types.ts：GIF 只是导出格式之一，
 * 没必要让它出现在每个 processor 实现都要读的类型文件里。
 */

export interface GifFrameInput {
  /** 该帧的 PNG 字节。 */
  readonly png: Uint8Array
  /** 显示时长（毫秒）；GIF 会取整到 10ms。 */
  readonly delayMs: number
}

export interface GifExportInput {
  readonly frames: readonly GifFrameInput[]
  /** 是否无限循环，默认 true。 */
  readonly repeat?: boolean
  /** 调色板量化速度档位 1..=30，越大越快但颜色越差。 */
  readonly quality?: number
}

export type GifExportErrorCode =
  | 'INVALID_REQUEST'
  | 'DECODE_FAILED'
  | 'ENCODE_FAILED'
  | 'SIZE_MISMATCH'
  | 'UNSUPPORTED_BACKEND'

export type GifExportResult =
  | { readonly ok: true; readonly bytes: Uint8Array; readonly frameCount: number }
  | { readonly ok: false; readonly code: GifExportErrorCode; readonly message: string }
