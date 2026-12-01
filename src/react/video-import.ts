import type { DocumentAsset, EditorDocument } from '../core/index.js'
import type { DocumentPatch } from '../engine/types.js'

/** VIDEO-01：MP4 片段抽帧计划 / 导入补丁（纯函数）。 */
export const VIDEO_FPS_OPTIONS: readonly number[] = [6, 10, 12, 15, 24]
export const VIDEO_MAX_FRAMES = 300
export const VIDEO_MAX_CLIP_SECONDS = 30

export interface VideoFramePlan {
  readonly count: number
  readonly timesSec: readonly number[]
  readonly durationMs: number
  readonly error?: 'INVALID_RANGE' | 'CLIP_TOO_LONG' | 'FRAME_LIMIT' | 'NO_FRAMES'
}

export function computeVideoFramePlan(input: {
  readonly durationSec: number
  readonly inSec: number
  readonly outSec: number
  readonly fps: number
}): VideoFramePlan {
  const { durationSec, inSec, outSec, fps } = input
  if (!Number.isFinite(durationSec) || !Number.isFinite(inSec) || !Number.isFinite(outSec) || !Number.isFinite(fps) || fps <= 0) {
    return { count: 0, timesSec: [], durationMs: 0, error: 'INVALID_RANGE' }
  }
  if (inSec < 0 || outSec <= inSec || outSec > durationSec + 1e-6) {
    return { count: 0, timesSec: [], durationMs: 0, error: 'INVALID_RANGE' }
  }
  if (outSec - inSec > VIDEO_MAX_CLIP_SECONDS + 1e-6) {
    return { count: 0, timesSec: [], durationMs: 0, error: 'CLIP_TOO_LONG' }
  }
  const count = Math.floor((outSec - inSec) * fps + 1e-6)
  if (count < 1) return { count: 0, timesSec: [], durationMs: 0, error: 'NO_FRAMES' }
  if (count > VIDEO_MAX_FRAMES) return { count, timesSec: [], durationMs: 0, error: 'FRAME_LIMIT' }
  return {
    count,
    timesSec: Array.from({ length: count }, (_, index) => inSec + index / fps),
    durationMs: 1000 / fps,
  }
}

export function videoClipLayerName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim()
  return `${base || 'video'} clip`
}

export interface VideoImportInput {
  readonly layerId: string
  readonly assetId: string
  readonly name: string
  readonly dataUrl?: string
  readonly source?: DocumentAsset['source']
  readonly width: number
  readonly height: number
}

export interface VideoImportPatchResult {
  readonly patches: readonly DocumentPatch[]
  readonly layerId: string
  readonly assetId: string
}

/** 新 image asset + 居中 image layer + rootLayerIds 追加（一次 applyPatches = 一笔 History）。 */
export function createVideoImportPatches(document: EditorDocument, input: VideoImportInput): VideoImportPatchResult {
  const scale = Math.min(1, (document.canvas.width * 0.9) / input.width, (document.canvas.height * 0.9) / input.height)
  const size = { width: input.width, height: input.height }
  const x = (document.canvas.width - input.width * scale) / 2
  const y = (document.canvas.height - input.height * scale) / 2
  const patches: DocumentPatch[] = [
    {
      op: 'add',
      path: ['assets', input.assetId],
      value: {
        id: input.assetId,
        kind: 'image',
        mimeType: 'image/png',
        source: input.source ?? { kind: 'data', data: input.dataUrl ?? '' },
        width: input.width,
        height: input.height,
      },
    },
    {
      op: 'add',
      path: ['layers', input.layerId],
      value: {
        id: input.layerId,
        type: 'image',
        name: input.name,
        parentId: null,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'source-over',
        size,
        transform: {
          x, y, scaleX: scale, scaleY: scale, rotation: 0, skewX: 0, skewY: 0,
          flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
        },
        assetId: input.assetId,
      },
    },
    { op: 'replace', path: ['rootLayerIds'], value: [...document.rootLayerIds, input.layerId] },
  ]
  return { patches, layerId: input.layerId, assetId: input.assetId }
}

export const VIDEO_IMPORT_EVENT = 'canvasforge:import-video'

export type VideoOutputScale = 'original' | '75' | '50' | '25' | 'fit1920' | 'fit1280'

/** 输出尺寸：原始/75%/50%/适配 1920 长边（不放大，向下取整）。 */
export function computeVideoOutputSize(width: number, height: number, scale: VideoOutputScale): { width: number; height: number } {
  const safeWidth = Math.max(1, Math.floor(width))
  const safeHeight = Math.max(1, Math.floor(height))
  if (scale === 'original') return { width: safeWidth, height: safeHeight }
  if (scale === '75') return { width: Math.max(1, Math.floor(safeWidth * 0.75)), height: Math.max(1, Math.floor(safeHeight * 0.75)) }
  if (scale === '50') return { width: Math.max(1, Math.floor(safeWidth * 0.5)), height: Math.max(1, Math.floor(safeHeight * 0.5)) }
  if (scale === '25') return { width: Math.max(1, Math.floor(safeWidth * 0.25)), height: Math.max(1, Math.floor(safeHeight * 0.25)) }
  const limit = scale === 'fit1280' ? 1280 : 1920
  const longest = Math.max(safeWidth, safeHeight)
  if (longest <= limit) return { width: safeWidth, height: safeHeight }
  const factor = limit / longest
  return { width: Math.max(1, Math.floor(safeWidth * factor)), height: Math.max(1, Math.floor(safeHeight * factor)) }
}

export const VIDEO_ESTIMATE_SAMPLE_COUNT = 3
export const VIDEO_APNG_WARN_BYTES = 64 * 1024 * 1024
export const VIDEO_APNG_BLOCK_BYTES = 96 * 1024 * 1024
export const VIDEO_PEAK_FACTOR = 4
export const VIDEO_PEAK_BASE_BYTES = 64 * 1024 * 1024
export const VIDEO_PEAK_BLOCK_BYTES = 768 * 1024 * 1024

export interface VideoSizeEstimate {
  readonly averagePngBytes: number
  readonly estimatedApngBytes: number
  readonly estimatedPeakBytes: number
  readonly level: 'ok' | 'warn' | 'blocked'
}

/** 用 3 个样本 PNG 平均大小估算 APNG/峰值内存。 */
export function estimateVideoImportSize(input: { readonly samplePngBytes: readonly number[]; readonly frameCount: number }): VideoSizeEstimate {
  const samples = input.samplePngBytes.filter((value) => Number.isFinite(value) && value >= 0)
  const frameCount = Number.isFinite(input.frameCount) ? Math.max(0, input.frameCount) : 0
  const average = samples.length > 0 ? samples.reduce((sum, value) => sum + value, 0) / samples.length : 0
  const estimatedApngBytes = average * frameCount
  const estimatedPeakBytes = estimatedApngBytes * VIDEO_PEAK_FACTOR + VIDEO_PEAK_BASE_BYTES
  const level = estimatedApngBytes > VIDEO_APNG_BLOCK_BYTES || estimatedPeakBytes > VIDEO_PEAK_BLOCK_BYTES
    ? 'blocked'
    : estimatedApngBytes > VIDEO_APNG_WARN_BYTES ? 'warn' : 'ok'
  return { averagePngBytes: average, estimatedApngBytes, estimatedPeakBytes, level }
}

export function estimateSampleTimes(inSec: number, outSec: number, count = VIDEO_ESTIMATE_SAMPLE_COUNT): readonly number[] {
  if (!Number.isFinite(inSec) || !Number.isFinite(outSec) || outSec <= inSec || count <= 0) return []
  const span = outSec - inSec
  const epsilon = Math.min(0.001, span / 100)
  return Array.from({ length: count }, (_, index) => count === 1 ? inSec : inSec + (span * index) / (count - 1))
    .map((time, index) => index === count - 1 ? Math.max(inSec, time - epsilon) : time)
}

export function formatEstimateMb(bytes: number): string {
  return `${(Math.max(0, bytes) / (1024 * 1024)).toFixed(1)} MB`
}

/** 估算请求 token：参数变化后旧估算不得覆盖新结果。 */
export class VideoEstimateToken {
  private sequence = 0
  begin(): number { this.sequence += 1; return this.sequence }
  isCurrent(token: number): boolean { return token === this.sequence }
  cancel(): void { this.sequence += 1 }
}

export type VideoExportLoopSelection = 'keep' | 'infinite' | '1' | '2' | '3' | '5'

export function videoExportLoopCount(selection: VideoExportLoopSelection): number {
  if (selection === 'keep' || selection === 'infinite') return 0
  return Number(selection)
}

/** 导出文件名：`<safe base>-<in>-<out>.png`（in/out 毫秒级精度，非法字符替换）。 */
export function videoExportFileName(fileName: string, inSec: number, outSec: number): string {
  const base = fileName
    .replace(/\.[^.]+$/, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 100) || 'video'
  const safeIn = Number.isFinite(inSec) ? Math.max(0, inSec) : 0
  const safeOut = Number.isFinite(outSec) ? Math.max(safeIn, outSec) : safeIn
  /*
   * 扩展名用 .png：APNG 就是 PNG 的动画扩展，官方建议沿用 .png，
   * 系统与看图工具都能直接识别；.apng 反而常被当成未知类型。
   */
  return `${base}-${safeIn.toFixed(2)}-${safeOut.toFixed(2)}.png`
}

export interface VideoExportPlan {
  readonly fileName: string
  readonly loopCount: number
}

/** 导出计划：只产出文件名/loop，不触碰文档/History。 */
export function createVideoExportPlan(input: { readonly fileName: string; readonly inSec: number; readonly outSec: number; readonly loopSelection: VideoExportLoopSelection }): VideoExportPlan {
  return { fileName: videoExportFileName(input.fileName, input.inSec, input.outSec), loopCount: videoExportLoopCount(input.loopSelection) }
}
