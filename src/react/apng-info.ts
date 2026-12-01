import type { ApngInfoSuccess, ApngFrame } from '../processor/apng-types.js'

/** E6-APNG-01：APNG 帧信息 → 只读帧表行（纯函数）。 */
export interface ApngFrameRow {
  readonly index: number
  readonly rect: string
  readonly delayMs: number
  readonly delayKey: string
  readonly disposeKey: string
  readonly blendKey: string
  readonly dataChunks: number
  readonly usesDefaultImage: boolean
}

export interface ApngInfoSummary {
  readonly animated: boolean
  readonly width: number
  readonly height: number
  readonly numFrames: number
  readonly loopCount: number
  readonly infiniteLoop: boolean
  readonly frames: readonly ApngFrameRow[]
}

const DISPOSE_KEYS: Readonly<Record<string, string>> = {
  NONE: 'panel.canvasforge.builtin.properties.apng.disposeNone',
  BACKGROUND: 'panel.canvasforge.builtin.properties.apng.disposeBackground',
  PREVIOUS: 'panel.canvasforge.builtin.properties.apng.disposePrevious',
}

const BLEND_KEYS: Readonly<Record<string, string>> = {
  SOURCE: 'panel.canvasforge.builtin.properties.apng.blendSource',
  OVER: 'panel.canvasforge.builtin.properties.apng.blendOver',
}

export function apngDisposeLabelKey(name: string): string {
  return DISPOSE_KEYS[name] ?? ''
}

export function apngBlendLabelKey(name: string): string {
  return BLEND_KEYS[name] ?? ''
}

function frameRow(frame: ApngFrame): ApngFrameRow {
  return {
    index: frame.index,
    rect: `${frame.xOffset},${frame.yOffset} ${frame.width}×${frame.height}`,
    delayMs: frame.delayMs,
    delayKey: '',
    disposeKey: apngDisposeLabelKey(frame.disposeOpName),
    blendKey: apngBlendLabelKey(frame.blendOpName),
    dataChunks: frame.dataChunks,
    usesDefaultImage: frame.usesDefaultImage,
  }
}

export function summarizeApngInfo(result: ApngInfoSuccess): ApngInfoSummary {
  return {
    animated: result.animated,
    width: result.width,
    height: result.height,
    numFrames: result.numFrames,
    loopCount: result.loopCount,
    infiniteLoop: result.loopCount === 0,
    frames: result.frames.map(frameRow),
  }
}
