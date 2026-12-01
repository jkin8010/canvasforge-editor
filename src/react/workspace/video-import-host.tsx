import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { ApngEncodeFrame } from '../../processor/apng-encode-types.js'
import { useEditor } from '../editor/editor-context.js'
import { useI18n } from '../../i18n/index.js'
import {
  VIDEO_FPS_OPTIONS, VIDEO_IMPORT_EVENT, VideoEstimateToken, computeVideoFramePlan, computeVideoOutputSize,
  createVideoExportPlan, createVideoImportPatches, estimateSampleTimes, estimateVideoImportSize, formatEstimateMb, videoClipLayerName, type VideoExportLoopSelection, type VideoOutputScale,
} from '../video-import.js'
import { APNG_LOOP_SELECTIONS, downloadApngBlob } from '../apng-export.js'
import { getLocalAssetStore, getLocalAssetThreshold, isLargeLocalAsset } from '../assets/local-asset-store.js'
import {
  VIDEO_MATTING_MAX_FRAMES, VideoMattingError, composeFrameWithMatte, resolveVideoMattingMode, resolveVideoMattingProvider,
  videoMattingFrameLimitError,
} from '../video/video-matting.js'

interface VideoMeta {
  durationSec: number
  width: number
  height: number
}

/** VIDEO-01：Playground「导入视频」对话框（挂在 EditorProvider 内，可 applyPatches/选中图层）。 */
export function VideoImportHost(): React.ReactNode {
  const { t } = useI18n()
  const { document, processor, applyPatches, setSelection } = useEditor()
  const [file, setFile] = useState<File | null>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [meta, setMeta] = useState<VideoMeta | null>(null)
  const [inSec, setInSec] = useState('0')
  const [outSec, setOutSec] = useState('0')
  const [fps, setFps] = useState('10')
  const [scale, setScale] = useState<VideoOutputScale>('original')
  const [scrub, setScrub] = useState('0')
  const [importing, setImporting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportLoop, setExportLoop] = useState<VideoExportLoopSelection>('keep')
  const [exportStatus, setExportStatus] = useState<string | null>(null)
  const [assetWarning, setAssetWarning] = useState<string | null>(null)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState<{ code: string; message?: string } | null>(null)
  const [estimating, setEstimating] = useState(false)
  const [estimate, setEstimate] = useState<ReturnType<typeof estimateVideoImportSize> | null>(null)
  const [estimateError, setEstimateError] = useState<string | null>(null)
  const matteMode = resolveVideoMattingMode(window.location.search)
  const matteProvider = useMemo(() => resolveVideoMattingProvider(matteMode), [matteMode])
  const [matteRunning, setMatteRunning] = useState(false)
  const [matteProgress, setMatteProgress] = useState('')
  const [matteBlob, setMatteBlob] = useState<Blob | null>(null)
  const [mattePreviewUrl, setMattePreviewUrl] = useState<string | null>(null)
  const [matteError, setMatteError] = useState<string | null>(null)
  const matteAbortRef = useRef<AbortController | null>(null)
  const matteSessionRef = useRef<number | null>(null)
  const estimateTokenRef = useRef(new VideoEstimateToken())
  const videoRef = useRef<HTMLVideoElement | null>(null)
  /*
   * 入点/出点滑块。
   *
   * 两个控制点共享一条轨道：拖动时实时 seek 预览，并在控制点上方浮出当前帧的缩略图；
   * 手停 3 秒后缩略图淡出，避免一直挡着画面。
   */
  const trimTrackRef = useRef<HTMLDivElement | null>(null)
  const tipCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const draggingRef = useRef<'in' | 'out' | null>(null)
  const tipHideTimerRef = useRef<number | undefined>(undefined)
  const [tip, setTip] = useState<{ ratio: number; time: number; visible: boolean }>({ ratio: 0, time: 0, visible: false })
  /*
   * 拖动期间冻结的估算结果。
   *
   * 拖手柄时 in/out 每帧都在变，帧数与体积跟着重算，估算文案在 1 行与 2 行之间来回切，
   * 弹窗高度随之跳动、整块内容上下抖。拖动期间沿用按下那一刻的数字，松手再刷新。
   */
  const [dragFrozen, setDragFrozen] = useState<{ plan: ReturnType<typeof computeVideoFramePlan> | null; estimate: ReturnType<typeof estimateVideoImportSize> | null } | null>(null)
  const cancelledRef = useRef(false)
  const sessionRef = useRef<number | null>(null)
  const urlRef = useRef<string | null>(null)

  const reset = useCallback(() => {
    cancelledRef.current = true
    matteAbortRef.current?.abort()
    matteAbortRef.current = null
    estimateTokenRef.current.cancel()
    setEstimating(false)
    setEstimate(null)
    setEstimateError(null)
    const sessionId = sessionRef.current
    sessionRef.current = null
    if (sessionId !== null) void processor?.apngEncodeCancel?.({ sessionId })
    const matteSession = matteSessionRef.current
    matteSessionRef.current = null
    if (matteSession !== null) void processor?.apngEncodeCancel?.({ sessionId: matteSession })
    setMatteRunning(false)
    setMatteProgress('')
    setMatteBlob(null)
    setMattePreviewUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous)
      return null
    })
    setMatteError(null)
    setFile(null)
    setMeta(null)
    setImporting(false)
    setExporting(false)
    setExportStatus(null)
    setAssetWarning(null)
    setProgress('')
    setError(null)
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current)
      urlRef.current = null
    }
    setUrl(null)
  }, [processor])

  useEffect(() => {
    function handleImport(event: Event): void {
      const nextFile = (event as CustomEvent<File>).detail
      if (!(nextFile instanceof File)) return
      reset()
      cancelledRef.current = false
      setFile(nextFile)
      setError(null)
      const objectUrl = URL.createObjectURL(nextFile)
      urlRef.current = objectUrl
      setUrl(objectUrl)
    }
    window.addEventListener(VIDEO_IMPORT_EVENT, handleImport)
    return () => {
      window.removeEventListener(VIDEO_IMPORT_EVENT, handleImport)
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
      const sessionId = sessionRef.current
      sessionRef.current = null
      if (sessionId !== null) void processor?.apngEncodeCancel?.({ sessionId })
      const matteSession = matteSessionRef.current
      matteSessionRef.current = null
      if (matteSession !== null) void processor?.apngEncodeCancel?.({ sessionId: matteSession })
      matteAbortRef.current?.abort()
    }
  }, [reset])

  const duration = meta?.durationSec ?? 0
  const plan = meta ? computeVideoFramePlan({ durationSec: duration, inSec: Number(inSec), outSec: Number(outSec), fps: Number(fps) }) : null
  const planError = plan?.error
  // 拖动中沿用按下时的快照，避免估算文案随手柄跳动。
  const shownPlan = dragFrozen ? dragFrozen.plan : plan
  const shownPlanError = shownPlan?.error
  const shownEstimate = dragFrozen ? dragFrozen.estimate : estimate
  const outputSize = meta ? computeVideoOutputSize(meta.width, meta.height, scale) : { width: 0, height: 0 }
  const streamSupported = Boolean(processor?.apngEncodeBegin && processor?.apngEncodeAddFrame && processor?.apngEncodeFinish && processor?.apngEncodeCancel && processor.capabilities.has('apng-encode-stream'))
  const processing = importing || exporting || matteRunning
  const canImport = Boolean(plan && !planError && streamSupported && !processing && !estimating && estimate?.level !== 'blocked')
  const canExport = canImport
  const matteFrameLimit = VIDEO_MATTING_MAX_FRAMES
  const frameLimitError = plan ? videoMattingFrameLimitError(plan.count, matteFrameLimit) : undefined
  const canMatte = Boolean(plan && !planError && streamSupported && matteProvider && !processing && !frameLimitError)

  function handleLoadedMetadata(): void {
    const video = videoRef.current
    if (!video) return
    const next = { durationSec: video.duration || 0, width: video.videoWidth, height: video.videoHeight }
    setMeta(next)
    setInSec('0')
    setOutSec(String(next.durationSec))
    setScrub('0')
  }

  function seekPreview(value: number): void {
    setScrub(String(value))
    const video = videoRef.current
    if (video) video.currentTime = value
  }

  /** 把当前帧画到浮层缩略图上（video 完成 seek 后调用）。 */
  function captureTipFrame(): void {
    const video = videoRef.current
    const canvas = tipCanvasRef.current
    if (!video || !canvas || video.videoWidth === 0) return
    // 缩略图按 16:9 的宽度给一块固定画布，高度按源视频比例算，避免拉伸。
    const width = 120
    const height = Math.max(1, Math.round((video.videoHeight / video.videoWidth) * width))
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    const context = canvas.getContext('2d')
    if (!context) return
    context.drawImage(video, 0, 0, width, height)
  }

  function durationSeconds(): number {
    const total = Number(meta?.durationSec ?? 0)
    return Number.isFinite(total) && total > 0 ? total : 0
  }

  /** 指针位置换算成时间；越界自动夹到 [0, duration]。 */
  function timeFromPointer(clientX: number): number {
    const track = trimTrackRef.current
    const total = durationSeconds()
    if (!track || total <= 0) return 0
    const rect = track.getBoundingClientRect()
    if (rect.width <= 0) return 0
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    return Math.round(ratio * total * 100) / 100
  }

  function showTip(time: number): void {
    const total = durationSeconds()
    const ratio = total > 0 ? Math.min(1, Math.max(0, time / total)) : 0
    setTip({ ratio, time, visible: true })
    // 重新按住时取消上一次的淡出。
    window.clearTimeout(tipHideTimerRef.current)
  }

  /** 松手后 3 秒淡出；期间再次拖动会重置计时。 */
  function scheduleTipHide(): void {
    window.clearTimeout(tipHideTimerRef.current)
    tipHideTimerRef.current = window.setTimeout(() => {
      setTip((current) => ({ ...current, visible: false }))
    }, 3000)
  }

  function handleTrimPointerDown(event: React.PointerEvent<HTMLDivElement>): void {
    if (processing || !meta) return
    // 按下时选离指针更近的那个控制点，省得先精确点中手柄。
    const time = timeFromPointer(event.clientX)
    const currentIn = Number(inSec) || 0
    const currentOut = Number(outSec) || 0
    const handle: 'in' | 'out' = Math.abs(time - currentIn) <= Math.abs(time - currentOut) ? 'in' : 'out'
    draggingRef.current = handle
    setDragFrozen({ plan, estimate })
    event.currentTarget.setPointerCapture(event.pointerId)
    applyTrimHandle(handle, time)
  }

  function handleTrimPointerMove(event: React.PointerEvent<HTMLDivElement>): void {
    const handle = draggingRef.current
    if (!handle || processing) return
    applyTrimHandle(handle, timeFromPointer(event.clientX))
  }

  function handleTrimPointerUp(event: React.PointerEvent<HTMLDivElement>): void {
    if (!draggingRef.current) return
    draggingRef.current = null
    // 松手才让估算跟上新的入点/出点。
    setDragFrozen(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    scheduleTipHide()
  }

  /** 写入入点或出点，并同步预览与浮层。两个点互不越界。 */
  function applyTrimHandle(handle: 'in' | 'out', time: number): void {
    const total = durationSeconds()
    if (total <= 0) return
    if (handle === 'in') {
      const next = Math.min(time, Number(outSec) || total)
      setInSec(String(next))
      seekPreview(next)
      showTip(next)
      return
    }
    const next = Math.max(time, Number(inSec) || 0)
    setOutSec(String(next))
    seekPreview(next)
    showTip(next)
  }

  async function seekTo(video: HTMLVideoElement, time: number): Promise<void> {
    if (Math.abs(video.currentTime - time) < 1e-4 && video.readyState >= 2) return
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => { cleanup(); reject(new Error('VIDEO_SEEK_TIMEOUT')) }, 8_000)
      const onSeeked = (): void => { cleanup(); resolve() }
      const onError = (): void => { cleanup(); reject(new Error('VIDEO_SEEK_FAILED')) }
      function cleanup(): void {
        window.clearTimeout(timeout)
        video.removeEventListener('seeked', onSeeked)
        video.removeEventListener('error', onError)
      }
      video.addEventListener('seeked', onSeeked, { once: true })
      video.addEventListener('error', onError, { once: true })
      video.currentTime = time
    })
  }

  async function waitForDecodedVideoFrame(_video: HTMLVideoElement): Promise<void> {
    // Give the browser one painted frame after `seeked`; WebKit can otherwise
    // hand back the previous frame when canvas sampling/drawing immediately.
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))
    })
  }

  useEffect(() => {
    if (!meta || !plan || planError) {
      setEstimate(null)
      setEstimateError(null)
      setEstimating(false)
      return
    }
    if (importing) return
    const token = estimateTokenRef.current.begin()
    let cancelled = false
    setEstimating(true)
    setEstimate(null)
    setEstimateError(null)
    const output = computeVideoOutputSize(meta.width, meta.height, scale)
    void (async () => {
      const video = videoRef.current
      if (!video) return
      const canvas = window.document.createElement('canvas')
      canvas.width = output.width
      canvas.height = output.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('CANVAS_UNAVAILABLE')
      const sampleBytes: number[] = []
      for (const time of estimateSampleTimes(Number(inSec), Number(outSec))) {
        if (cancelled || !estimateTokenRef.current.isCurrent(token)) return
        await seekTo(video, Math.min(time, Math.max(0, meta.durationSec - 0.001)))
        await waitForDecodedVideoFrame(video)
        context.clearRect(0, 0, canvas.width, canvas.height)
        context.drawImage(video, 0, 0, canvas.width, canvas.height)
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
        if (!blob) throw new Error('ESTIMATE_SAMPLE_FAILED')
        sampleBytes.push(blob.size)
        await new Promise<void>((resolve) => { window.setTimeout(resolve, 0) })
      }
      if (cancelled || !estimateTokenRef.current.isCurrent(token)) return
      setEstimate(estimateVideoImportSize({ samplePngBytes: sampleBytes, frameCount: plan.count }))
      setEstimating(false)
    })().catch((caught) => {
      if (!cancelled && estimateTokenRef.current.isCurrent(token)) {
        setEstimateError(caught instanceof Error ? caught.message : 'ESTIMATE_FAILED')
        setEstimating(false)
      }
    })
    return () => {
      cancelled = true
      estimateTokenRef.current.cancel()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta?.durationSec, meta?.width, meta?.height, inSec, outSec, fps, scale, importing])

  async function encodeClip(loopCount: number): Promise<Blob | null> {
    if (!plan || planError || !processor?.apngEncodeBegin || !processor.apngEncodeAddFrame || !processor.apngEncodeFinish || !processor.apngEncodeCancel || !streamSupported || !meta) return null
    setError(null)
    cancelledRef.current = false
    let currentSession: number | null = null
    try {
      const video = videoRef.current
      if (!video) throw new Error('VIDEO_MISSING')
      const output = computeVideoOutputSize(meta.width, meta.height, scale)
      const begin = await processor.apngEncodeBegin({ canvas: output, loopCount, frameCount: plan.count })
      if (!begin.ok) { setError({ code: begin.error.code, message: begin.error.message }); return null }
      currentSession = begin.sessionId
      sessionRef.current = currentSession
      const canvas = window.document.createElement('canvas')
      canvas.width = output.width
      canvas.height = output.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('CANVAS_UNAVAILABLE')
      for (let index = 0; index < plan.count; index += 1) {
        if (cancelledRef.current) { void processor.apngEncodeCancel({ sessionId: currentSession }); return null }
        await seekTo(video, Math.min(plan.timesSec[index]!, Math.max(0, meta.durationSec - 0.001)))
        await waitForDecodedVideoFrame(video)
        context.clearRect(0, 0, canvas.width, canvas.height)
        context.drawImage(video, 0, 0, canvas.width, canvas.height)
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
        if (!blob) throw new Error('FRAME_ENCODE_FAILED')
        const pngBase64 = await blobToBase64(blob)
        const added = await processor.apngEncodeAddFrame({ sessionId: currentSession, pngBase64, durationMs: plan.durationMs })
        if (!added.ok) { setError({ code: added.error.code, message: added.error.message }); return null }
        setProgress(t('editor.videoImport.progress', { current: index + 1, total: plan.count }))
        await new Promise<void>((resolve) => { window.setTimeout(resolve, 0) })
      }
      const finished = await processor.apngEncodeFinish({ sessionId: currentSession })
      sessionRef.current = null
      currentSession = null
      if (!finished.ok) { setError({ code: finished.error.code, message: finished.error.message }); return null }
      return finished.blob
    } catch (caught) {
      if (currentSession !== null && processor) void processor.apngEncodeCancel?.({ sessionId: currentSession })
      if (cancelledRef.current) return null
      setError({ code: caught instanceof Error ? caught.message : 'ENCODE_FAILED' })
      return null
    }
  }

  async function importClip(): Promise<void> {
    if (!canImport || importing) return
    setImporting(true)
    try {
      const blob = await encodeClip(0)
      if (!blob || !meta) return
      const output = computeVideoOutputSize(meta.width, meta.height, scale)
      const stored = await createClipAssetSource(blob)
      const source = stored.source
      const dataUrl = stored.dataUrl
      const fallbackCode = stored.fallbackCode
      const layerId = `video-clip-layer-${crypto.randomUUID()}`
      const assetId = `video-clip-asset-${crypto.randomUUID()}`
      const patches = createVideoImportPatches(document, {
        layerId,
        assetId,
        name: videoClipLayerName(file?.name ?? 'video'),
        dataUrl,
        source,
        width: output.width,
        height: output.height,
      })
      await applyPatches(patches.patches as never, 'Import video clip')
      setSelection([layerId])
      reset()
      if (fallbackCode) setAssetWarning(t('editor.videoImport.localAssetFallback', { code: fallbackCode }))
    } finally {
      if (!cancelledRef.current) setImporting(false)
    }
  }

  async function createClipAssetSource(blob: Blob): Promise<{
    source: { kind: 'local'; store: 'indexeddb'; key: string; mimeType: string; byteSize: number; checksum?: string } | { kind: 'data'; data: string }
    dataUrl?: string
    fallbackCode?: string
  }> {
    if (blob.size >= getLocalAssetThreshold()) {
      const stored = await getLocalAssetStore().putBlob(blob, { mimeType: 'image/png' })
      if (stored.ok) {
        return { source: { kind: 'local', store: 'indexeddb', key: stored.key, mimeType: 'image/png', byteSize: stored.byteSize, ...(stored.checksum ? { checksum: stored.checksum } : {}) } }
      }
      const dataUrl = await blobToDataUrl(blob)
      return { source: { kind: 'data', data: dataUrl }, dataUrl, fallbackCode: stored.error.code }
    }
    const dataUrl = await blobToDataUrl(blob)
    return { source: { kind: 'data', data: dataUrl }, dataUrl }
  }

  async function cancelMatte(): Promise<void> {
    matteAbortRef.current?.abort()
    matteAbortRef.current = null
    const session = matteSessionRef.current
    matteSessionRef.current = null
    if (session !== null) await processor?.apngEncodeCancel?.({ sessionId: session })
    setMatteRunning(false)
    setMatteProgress('')
    setMatteError(null)
    setMattePreviewUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous)
      return null
    })
    setMatteBlob(null)
  }

  async function runMatte(): Promise<void> {
    if (!canMatte || !plan || !meta || !processor || !matteProvider) return
    const beginEncode = processor.apngEncodeBegin!.bind(processor)
    const addFrame = processor.apngEncodeAddFrame!.bind(processor)
    const finishEncode = processor.apngEncodeFinish!.bind(processor)
    if (!beginEncode || !addFrame || !finishEncode) return
    const controller = new AbortController()
    matteAbortRef.current = controller
    setMatteRunning(true)
    setMatteError(null)
    setMatteProgress('')
    setMattePreviewUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous)
      return null
    })
    setMatteBlob(null)
    let currentSession: number | null = null
    try {
      if (videoMattingFrameLimitError(plan.count)) throw new VideoMattingError('VIDEO_MATTING_FRAME_LIMIT', 'Video matting frame limit exceeded')
      const video = videoRef.current
      if (!video) throw new VideoMattingError('VIDEO_MATTING_FRAME_FAILED', 'VIDEO_MISSING')
      const output = computeVideoOutputSize(meta.width, meta.height, scale)
      const begin = await beginEncode({ canvas: output, loopCount: 0, frameCount: plan.count })
      if (!begin.ok) throw new VideoMattingError('VIDEO_MATTING_ENCODE_FAILED', begin.error.code)
      currentSession = begin.sessionId
      matteSessionRef.current = currentSession
      const canvas = window.document.createElement('canvas')
      canvas.width = output.width
      canvas.height = output.height
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) throw new VideoMattingError('VIDEO_MATTING_FRAME_FAILED', 'CANVAS_UNAVAILABLE')
      for (let index = 0; index < plan.count; index += 1) {
        if (controller.signal.aborted) throw new VideoMattingError('VIDEO_MATTING_CANCELLED', 'cancelled')
        await seekTo(video, Math.min(plan.timesSec[index]!, Math.max(0, meta.durationSec - 0.001)))
        await waitForDecodedVideoFrame(video)
        context.clearRect(0, 0, canvas.width, canvas.height)
        context.drawImage(video, 0, 0, canvas.width, canvas.height)
        const source = context.getImageData(0, 0, canvas.width, canvas.height)
        const matted = await matteProvider.matte({
          rgba: source.data as unknown as Uint8ClampedArray,
          width: canvas.width,
          height: canvas.height,
          index,
          timeSec: plan.timesSec[index]!,
        }, controller.signal)
        if (controller.signal.aborted) throw new VideoMattingError('VIDEO_MATTING_CANCELLED', 'cancelled')
        const composed = composeFrameWithMatte(source.data, matted.coverage)
        const frameImage = context.createImageData(canvas.width, canvas.height)
        frameImage.data.set(composed)
        context.putImageData(frameImage, 0, 0)
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
        if (!blob) throw new VideoMattingError('VIDEO_MATTING_FRAME_FAILED', 'FRAME_ENCODE_FAILED')
        const added = await addFrame({ sessionId: currentSession, pngBase64: await blobToBase64(blob), durationMs: plan.durationMs })
        if (!added.ok) throw new VideoMattingError('VIDEO_MATTING_ENCODE_FAILED', added.error.code)
        setMatteProgress(t('editor.videoMatting.progress', { current: index + 1, total: plan.count }))
        await new Promise<void>((resolve) => { window.setTimeout(resolve, 0) })
      }
      const finished = await finishEncode({ sessionId: currentSession })
      matteSessionRef.current = null
      currentSession = null
      if (!finished.ok) throw new VideoMattingError('VIDEO_MATTING_ENCODE_FAILED', finished.error.code)
      setMatteBlob(finished.blob)
      setMattePreviewUrl(URL.createObjectURL(finished.blob))
      setMatteProgress(t('editor.videoMatting.ready', { count: plan.count }))
    } catch (caught) {
      if (currentSession !== null) {
        void processor.apngEncodeCancel?.({ sessionId: currentSession })
        matteSessionRef.current = null
        currentSession = null
      }
      if (controller.signal.aborted) {
        setMatteError(null)
      } else {
        setMatteError(caught instanceof VideoMattingError ? caught.code : 'VIDEO_MATTING_PROVIDER_FAILED')
      }
    } finally {
      if (matteAbortRef.current === controller) matteAbortRef.current = null
      setMatteRunning(false)
    }
  }

  async function applyMatte(): Promise<void> {
    if (!matteBlob || !meta) return
    const output = computeVideoOutputSize(meta.width, meta.height, scale)
    const stored = await createClipAssetSource(matteBlob)
    const layerId = `video-matte-layer-${crypto.randomUUID()}`
    const assetId = `video-matte-asset-${crypto.randomUUID()}`
    const patches = createVideoImportPatches(document, {
      layerId,
      assetId,
      name: `${videoClipLayerName(file?.name ?? 'video')} matte`,
      dataUrl: stored.dataUrl,
      source: stored.source,
      width: output.width,
      height: output.height,
    })
    await applyPatches(patches.patches as never, 'Apply video matte')
    setSelection([layerId])
    reset()
    if (stored.fallbackCode) setAssetWarning(t('editor.videoImport.localAssetFallback', { code: stored.fallbackCode }))
  }

  async function exportClip(): Promise<void> {
    if (!canExport || exporting || !meta) return
    const exportPlan = createVideoExportPlan({ fileName: file?.name ?? 'video', inSec: Number(inSec), outSec: Number(outSec), loopSelection: exportLoop })
    setExporting(true)
    setExportStatus(null)
    try {
      const blob = await encodeClip(exportPlan.loopCount)
      if (!blob) return
      downloadApngBlob(blob, exportPlan.fileName)
      setExportStatus(t('editor.videoImport.exportDone', { file: exportPlan.fileName }))
    } finally {
      if (!cancelledRef.current) setExporting(false)
    }
  }

  if (!file) return assetWarning ? <div className="canvasforge-video-asset-warning" role="status" data-canvasforge-video-asset-warning data-canvasforge-video-asset-warning-toast>{assetWarning}</div> : null
  return (
    <div className="canvasforge-video-import-backdrop" role="dialog" aria-modal="true" data-canvasforge-video-dialog>
      <div className="canvasforge-video-import-dialog" data-canvasforge-video-panel>
        {/*
          弹窗分三段：固定标题、可滚动主体、固定页脚。
          之前所有内容顺排到底，底部按钮会随内容滚走；标题也没有关闭入口。
        */}
        <header className="canvasforge-video-dialog-head">
          <h3>{t('editor.videoImport.title')}</h3>
          <button
            type="button"
            className="canvasforge-video-dialog-close"
            aria-label={t('editor.videoImport.cancel')}
            data-canvasforge-video-action="close"
            onClick={() => { cancelledRef.current = true; reset() }}
          >
            ×
          </button>
        </header>
        <div className="canvasforge-video-dialog-body">
        {url && (
          <video
            ref={videoRef}
            className="canvasforge-video-preview"
            data-canvasforge-video-preview
            src={url}
            muted
            playsInline
            preload="auto"
            onLoadedMetadata={handleLoadedMetadata}
            // 每完成一次 seek 就刷新浮层里的帧，拖动时缩略图才跟着走。
            onSeeked={captureTipFrame}
            onError={() => setError({ code: 'VIDEO_DECODE_FAILED' })}
          />
        )}
        {meta ? (
          <p className="canvasforge-placeholder-text" data-canvasforge-video-meta>
            {file.name} · {meta.durationSec.toFixed(2)}s · {meta.width}×{meta.height}
          </p>
        ) : <p className="canvasforge-placeholder-text">{t('editor.videoImport.loading')}</p>}
        {meta && (
          <>
            <section className="canvasforge-video-section">
              <h4>{t('editor.videoImport.scrub')}</h4>
              {/*
                入点/出点双滑块。
                两个控制点共用一条轨道，拖动时实时跳帧并在控制点上方浮出该帧的缩略图；
                手停 3 秒缩略图淡出，不挡预览画面。
              */}
              <div
                className="canvasforge-video-trim"
                data-canvasforge-video-trim
                ref={trimTrackRef}
                onPointerDown={handleTrimPointerDown}
                onPointerMove={handleTrimPointerMove}
                onPointerUp={handleTrimPointerUp}
                onPointerCancel={handleTrimPointerUp}
                role="group"
                aria-label={t('editor.videoImport.scrub')}
              >
                <div className="canvasforge-video-trim-rail" />
                <div
                  className="canvasforge-video-trim-fill"
                  data-canvasforge-video-trim-fill
                  style={{ left: `${(Number(inSec) / (meta.durationSec || 1)) * 100}%`, right: `${100 - (Number(outSec) / (meta.durationSec || 1)) * 100}%` }}
                />
                <button
                  type="button"
                  className="canvasforge-video-trim-handle"
                  data-canvasforge-video-trim-handle="in"
                  aria-label={t('editor.videoImport.in')}
                  disabled={processing}
                  style={{ left: `${(Number(inSec) / (meta.durationSec || 1)) * 100}%` }}
                />
                <button
                  type="button"
                  className="canvasforge-video-trim-handle"
                  data-canvasforge-video-trim-handle="out"
                  aria-label={t('editor.videoImport.out')}
                  disabled={processing}
                  style={{ left: `${(Number(outSec) / (meta.durationSec || 1)) * 100}%` }}
                />
                <div
                  className="canvasforge-video-tip"
                  data-canvasforge-video-tip
                  data-visible={tip.visible ? 'true' : 'false'}
                  style={{ left: `${tip.ratio * 100}%` }}
                >
                  <canvas ref={tipCanvasRef} className="canvasforge-video-tip-canvas" data-canvasforge-video-tip-canvas />
                  <span className="canvasforge-video-tip-time">{tip.time.toFixed(2)}s</span>
                </div>
              </div>
            </section>
            <section className="canvasforge-video-section">
              <h4>{t('editor.videoImport.in')} / {t('editor.videoImport.out')}</h4>
              <div className="canvasforge-video-grid">
                <label><span>{t('editor.videoImport.in')}</span><input data-canvasforge-video-in type="number" min={0} max={meta.durationSec} step={0.01} value={inSec} disabled={processing} onChange={(event) => setInSec(event.target.value)} /></label>
                <label><span>{t('editor.videoImport.out')}</span><input data-canvasforge-video-out type="number" min={0} max={meta.durationSec} step={0.01} value={outSec} disabled={processing} onChange={(event) => setOutSec(event.target.value)} /></label>
                <label><span>{t('editor.videoImport.fps')}</span>
                  <select data-canvasforge-video-fps value={fps} disabled={processing} onChange={(event) => setFps(event.target.value)}>
                    {VIDEO_FPS_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                  </select>
                </label>
                <label><span>{t('editor.videoImport.outputSize')}</span>
                  <select data-canvasforge-video-scale value={scale} disabled={processing} onChange={(event) => setScale(event.target.value as VideoOutputScale)}>
                    <option value="original">{t('editor.videoImport.scaleOriginal')}</option>
                    <option value="75">{t('editor.videoImport.scale75')}</option>
                    <option value="50">{t('editor.videoImport.scale50')}</option>
                    <option value="25">{t('editor.videoImport.scale25')}</option>
                    <option value="fit1920">{t('editor.videoImport.scaleFit1920')}</option>
                    <option value="fit1280">{t('editor.videoImport.scaleFit1280')}</option>
                  </select>
                </label>
              </div>
              <p className="canvasforge-placeholder-text" data-canvasforge-video-output-size>{outputSize.width}×{outputSize.height}</p>
              {/*
                拖动期间显示按下那一刻的估算，松手才更新。
                数字跟着手柄跳会让整块文案重排，弹窗高度一变，画面就像在抖。
              */}
              <p className="canvasforge-video-estimate-line canvasforge-placeholder-text" data-canvasforge-video-estimate data-canvasforge-video-estimate-error={shownPlanError ?? undefined}>
                {shownPlanError
                  ? t(`editor.videoImport.error.${shownPlanError}`)
                  : t('editor.videoImport.estimate', { count: shownPlan?.count ?? 0 })}
              </p>
              {!planError && (
                <div className="canvasforge-video-estimate-box" data-canvasforge-video-estimate-size
                  data-canvasforge-video-estimate-bytes={estimate ? Math.round(estimate.estimatedApngBytes) : undefined}
                  data-canvasforge-video-estimate-blocked={estimate ? (estimate.level === 'blocked' ? 'true' : 'false') : undefined}
                >
                  {/*
                    拖动期间完全按快照渲染，不看实时的 estimating / level / error。
                    否则手一停，估算任务跑起来把这一行换成「估算中…」，行数与高度又变一次，
                    弹窗仍然会跳；而这时用户正盯着上方的预览画面。
                  */}
                  {estimating && !dragFrozen && <p className="canvasforge-placeholder-text" data-canvasforge-video-estimate-loading>{t('editor.videoImport.estimating')}</p>}
                  {shownEstimate && (dragFrozen ? true : !estimating) && (
                    <p className="canvasforge-placeholder-text canvasforge-video-estimate-line">
                      {t('editor.videoImport.estimateSize', {
                        apng: formatEstimateMb(shownEstimate.estimatedApngBytes),
                        peak: formatEstimateMb(shownEstimate.estimatedPeakBytes),
                        width: outputSize.width,
                        height: outputSize.height,
                        frames: shownPlan?.count ?? 0,
                      })}
                    </p>
                  )}
                  {!dragFrozen && !estimating && estimate?.level === 'warn' && <p className="canvasforge-selection-options-notice" data-canvasforge-video-estimate-warning>{t('editor.videoImport.estimateWarn')}</p>}
                  {!dragFrozen && !estimating && estimate?.level === 'blocked' && <p className="canvasforge-selection-options-notice" data-canvasforge-video-estimate-blocked-message>{t('editor.videoImport.estimateBlocked')}</p>}
                  {!dragFrozen && estimateError && <p className="canvasforge-selection-options-notice" role="alert" data-canvasforge-video-estimate-error>{t('editor.videoImport.estimateFailed')}</p>}
                </div>
              )}
            </section>
            {!streamSupported ? <p className="canvasforge-selection-options-notice">{t('editor.videoImport.unavailable')}</p> : null}
            {assetWarning && <p className="canvasforge-selection-options-notice" data-canvasforge-video-asset-warning>{assetWarning}</p>}
            {error && <p className="canvasforge-selection-options-notice" role="alert" data-canvasforge-video-error={error.code}>
              {t('editor.videoImport.failed')} — {error.code}
              {error.code === 'CANVAS_TOO_LARGE' || error.code === 'OUTPUT_TOO_LARGE' ? ` · ${t('editor.videoImport.suggestScale')}` : ''}
            </p>}
            {processing && <p className="canvasforge-placeholder-text" data-canvasforge-video-progress>{progress || t('editor.videoImport.preparing')}</p>}
            <section className="canvasforge-video-section" data-canvasforge-video-matte-dialog data-canvasforge-video-matte-provider={matteMode}>
              <div className="canvasforge-video-matte">
                <div className="canvasforge-video-row">
                  <h4>{t('editor.videoMatting.title')}</h4>
                  <button type="button" data-canvasforge-video-matte disabled={!canMatte} onClick={() => { void runMatte() }}>{t('editor.videoMatting.run')}</button>
                  {matteRunning && <button type="button" data-canvasforge-video-matte-cancel onClick={() => { void cancelMatte() }}>{t('editor.videoMatting.cancel')}</button>}
                </div>
                {!matteProvider && <p className="canvasforge-selection-options-notice" data-canvasforge-video-matte-unavailable>{t('editor.videoMatting.unavailable')}</p>}
                {matteProvider && frameLimitError && <p className="canvasforge-selection-options-notice" data-canvasforge-video-matte-limit>{t('editor.videoMatting.frameLimit', { max: matteFrameLimit })}</p>}
                {matteProvider && !streamSupported && <p className="canvasforge-selection-options-notice">{t('editor.videoImport.unavailable')}</p>}
                {matteProgress && <p className="canvasforge-placeholder-text" data-canvasforge-video-matte-progress>{matteProgress}</p>}
                {matteError && <p className="canvasforge-selection-options-notice" role="alert" data-canvasforge-video-matte-error={matteError}>{t('editor.videoMatting.failed')} — {matteError}</p>}
                {mattePreviewUrl && (
                  <div className="canvasforge-video-matte-preview">
                    <img src={mattePreviewUrl} alt={t('editor.videoMatting.previewAlt')} data-canvasforge-video-matte-preview />
                    <div className="canvasforge-video-actions">
                      <button type="button" data-canvasforge-video-matte-apply onClick={() => { void applyMatte() }}>{t('editor.videoMatting.apply')}</button>
                    </div>
                  </div>
                )}
              </div>
            </section>
            <section className="canvasforge-video-section" data-canvasforge-video-export>
              <h4>{t('editor.videoImport.export')}</h4>
              <div className="canvasforge-video-grid">
                <label><span>{t('editor.videoImport.exportLoop')}</span>
                  <select data-canvasforge-video-export-loop value={exportLoop} disabled={processing} onChange={(event) => setExportLoop(event.target.value as VideoExportLoopSelection)}>
                    {APNG_LOOP_SELECTIONS.map((selection) => (
                      <option key={selection} value={selection}>
                        {selection === 'keep' ? t('editor.videoImport.loopKeep') : selection === 'infinite' ? t('editor.videoImport.loopInfinite') : selection}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <button type="button" className="canvasforge-video-block-button" data-canvasforge-video-export-action="download" disabled={!canExport} onClick={() => { void exportClip() }}>{t('editor.videoImport.export')}</button>
              {exportStatus && <p className="canvasforge-placeholder-text" data-canvasforge-video-export-status>{exportStatus}</p>}
            </section>
          </>
        )}
        {!meta && error && <p className="canvasforge-selection-options-notice" role="alert" data-canvasforge-video-error={error.code}>{t('editor.videoImport.failed')} — {error.code}</p>}
        </div>
        <footer className="canvasforge-video-dialog-foot">
          <button type="button" data-canvasforge-video-action="cancel" onClick={() => { cancelledRef.current = true; reset() }}>{t('editor.videoImport.cancel')}</button>
          {meta && <button type="button" className="canvasforge-video-primary" data-canvasforge-video-action="import" disabled={!canImport} onClick={() => { void importClip() }}>{t('editor.videoImport.import')}</button>}
        </footer>
      </div>
    </div>
  )
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  return `data:${blob.type || 'image/png'};base64,${btoa(binary)}`
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}
