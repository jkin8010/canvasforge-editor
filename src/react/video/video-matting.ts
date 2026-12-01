/**
 * VIDEO-04：视频逐帧 Matting Provider 契约 + 确定性 Mock + alpha 合成。
 *
 * 宿主可以注入自己的 Provider；仓库内置一个确定性、离线的 Mock 实现，
 * 不自动上传、不调用任何远端服务。
 */
export interface VideoMattingFrame {
  /** RGBA8 像素（宽度×高度×4）。 */
  readonly rgba: Uint8ClampedArray
  readonly width: number
  readonly height: number
  readonly index: number
  readonly timeSec: number
}

export interface VideoMattingCoverage {
  /** 逐像素 coverage 0–255（长度=width×height）。 */
  readonly coverage: Uint8Array
}

export interface VideoMattingProvider {
  readonly id: string
  readonly label: string
  matte(frame: VideoMattingFrame, signal: AbortSignal): Promise<VideoMattingCoverage>
}

export type VideoMattingMode = 'mock' | 'off'

export const VIDEO_MATTING_MAX_FRAMES = 60

export type VideoMattingErrorCode =
  | 'VIDEO_MATTING_UNAVAILABLE'
  | 'VIDEO_MATTING_FRAME_LIMIT'
  | 'VIDEO_MATTING_CANCELLED'
  | 'VIDEO_MATTING_PROVIDER_FAILED'
  | 'VIDEO_MATTING_FRAME_FAILED'
  | 'VIDEO_MATTING_ENCODE_FAILED'

export class VideoMattingError extends Error {
  readonly code: VideoMattingErrorCode
  constructor(code: VideoMattingErrorCode, message: string) {
    super(message)
    this.name = 'VideoMattingError'
    this.code = code
  }
}

/** `?video-matting=off` 关闭；缺省使用离线 Mock Provider。 */
export function resolveVideoMattingMode(search: string): VideoMattingMode {
  const value = new URLSearchParams(search).get('video-matting')
  if (value === 'off') return 'off'
  return 'mock'
}

export function videoMattingFrameLimitError(frameCount: number, maxFrames = VIDEO_MATTING_MAX_FRAMES): VideoMattingErrorCode | undefined {
  return frameCount > maxFrames ? 'VIDEO_MATTING_FRAME_LIMIT' : undefined
}

/**
 * deterministic mock：椭圆主体 × 亮度调制，输出 0–255 coverage。
 * 同一帧同一像素永远同值；离中心越远越透明，暗部进一步降低不透明度。
 */
export function mockMatteCoverage(rgba: ArrayLike<number>, width: number, height: number): Uint8Array {
  const coverage = new Uint8Array(width * height)
  const cx = width / 2
  const cy = height / 2
  const radius = Math.max(1, Math.min(width, height) * 0.42)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4
      const alpha = rgba[offset + 3] ?? 255
      const luma = ((rgba[offset] ?? 0) * 299 + (rgba[offset + 1] ?? 0) * 587 + (rgba[offset + 2] ?? 0) * 114) / 1000
      const distance = Math.hypot((x + 0.5 - cx) / radius, (y + 0.5 - cy) / radius)
      const radial = Math.max(0, Math.min(1, 1 - distance * distance))
      const value = Math.round(radial * (0.35 + 0.65 * (luma / 255)) * 255)
      coverage[y * width + x] = Math.max(0, Math.min(255, Math.round((value * alpha) / 255)))
    }
  }
  return coverage
}

export const mockVideoMattingProvider: VideoMattingProvider = {
  id: 'mock-ellipse',
  label: 'Mock ellipse matte (deterministic)',
  async matte(frame, signal) {
    if (signal.aborted) throw new VideoMattingError('VIDEO_MATTING_CANCELLED', 'Video matting was cancelled')
    if (frame.rgba.length !== frame.width * frame.height * 4) {
      throw new VideoMattingError('VIDEO_MATTING_PROVIDER_FAILED', 'Frame RGBA length does not match dimensions')
    }
    return { coverage: mockMatteCoverage(frame.rgba, frame.width, frame.height) }
  },
}

export function resolveVideoMattingProvider(mode: VideoMattingMode): VideoMattingProvider | undefined {
  return mode === 'mock' ? mockVideoMattingProvider : undefined
}

/** 帧 alpha = 原 alpha × coverage/255；RGB 不变。返回新数组，不修改输入。 */
export function composeFrameWithMatte(rgba: ArrayLike<number>, coverage: ArrayLike<number>): Uint8ClampedArray {
  const output = new Uint8ClampedArray(rgba.length)
  for (let index = 0; index < rgba.length; index += 4) {
    output[index] = rgba[index] ?? 0
    output[index + 1] = rgba[index + 1] ?? 0
    output[index + 2] = rgba[index + 2] ?? 0
    const pixel = index / 4
    output[index + 3] = Math.round(((rgba[index + 3] ?? 0) * (coverage[pixel] ?? 0)) / 255)
  }
  return output
}
