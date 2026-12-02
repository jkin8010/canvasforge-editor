import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { EditorWorkspace } from '../src/react/workspace/editor-workspace.js'
import { createBrowserLayoutStorage } from './browser-layout-storage.js'
import {
  createPlaygroundDocuments,
  createLeaferPreviewFactory,
  readPlaygroundEngineSelection,
  type PlaygroundScenarioId,
} from './editor-fixtures.js'
import './playground.css'
import '../src/react/styles.css'
import { createRustWasmProcessor, inspectPngWithRust } from './rust-wasm-processor.js'
import { createObjectSelectionMockPlugin } from './object-selection-mock.js'
import { registerMockAiCutoutProviders } from './ai-cutout-mock.js'
import { installWandParityProbe } from './wand-parity-probe.js'
import {
  createProcessorStatusTracker,
  selectRuntimeStatus,
} from './processor-status.js'
import { PlaygroundLab, PlaygroundLocalePicker } from './playground-lab.js'
import { PlaygroundProjectBar } from './project-bar.js'
import { installProjectIoTestApi, loadPlaygroundProjectIo, ProjectIoBridgeError } from './project-io.js'
import { exportDocumentPng } from '../src/react/export/export-document.js'
import {
  applyUnpackedProjectAsync,
  base64ToBytes,
  buildPackRequestAsync,
  projectErrorNoticeKey,
  type ProjectExtras,
} from '../src/react/project/project-document.js'
import { getLocalAssetStore, getLocalAssetThreshold, setLocalAssetWriteFailureForTest, type LocalAssetEntry } from '../src/react/assets/local-asset-store.js'
import { selectImportedImageSource } from '../src/react/assets/image-import.js'
import { collectDocumentLocalAssetKeys, filterUnreferencedEntries } from '../src/react/assets/referenced-assets.js'
import { createPackPlan, packProjectStreaming, packProjectStreamingToOpfs } from '../src/react/project/project-stream.js'
import { clearOpfsProjectFiles, deleteOpfsProjectFile, listOpfsProjectFiles, opfsAvailable, openOpfsProjectWriter, probeOpfsWritable, readOpfsProjectFile, type OpfsProjectEntry } from './opfs-project.js'
import { clearLocalAssetUrls } from '../src/core/assets/local-assets.js'
import type { EditorDiagnostic } from '../src/react/types.js'
import type { EditorDocument } from '../src/core/index.js'
import { createImportedPngDocument, readPlaygroundLocale } from './editor-fixtures.js'
import { parsePngIhdr, parsePngIhdrFromDataUrl } from '../src/processor/png-ihdr.js'
import { createI18n, I18nProvider, useI18n } from '../src/i18n/index.js'

const selection = readPlaygroundEngineSelection(window.location.search)
// 引擎策略（2026-10-30 产品拍板）：**只保留 LeaferJS**。Fabric 适配器已移除，
// `?engine=fabric` 不再被识别（项目未上线，无需兼容旧链接）。
const engineFactory = createLeaferPreviewFactory()
// Rust/WASM processor is a backend, not the required foreground renderer.
// Leafer keeps ownership of interactive canvas editing while the
// WASM processor handles raster work.
//
// FIX-LAB-01（F3）：处理器从**创建**那一刻起只能算"已请求"，直到它真的成功完成过一次操作
// （掩码/画笔/通道等真实路径）才允许显示"已就绪"。一个**没被创建**的处理器则直接是"不可用"，
// 从不显示"已就绪"。判定依据是操作结果（见 `processor-status.ts`），不是 `?runtime=` 配置值。
const processorRequested = selection.runtimeState === 'wasm'
// 监听者集合而不是单个槽位：模块级单槽位会让后挂载的实例顶掉先挂载的订阅（多实例/热重载都会踩）。
const processorStatusListeners = new Set<() => void>()
const processorStatusTracker = createProcessorStatusTracker({
  initial: processorRequested ? 'requested' : 'unavailable',
  onChange: () => { for (const listener of processorStatusListeners) listener() },
})
const processor = processorRequested ? createRustWasmProcessor(processorStatusTracker) : undefined
// CUT-05：Mock Object Selection Provider 只在实验室注册；`?object-provider=none` 为离线路径。
const objectSelectionUnregisterAll: Array<() => void> = []
const registerObjectSelectionTestCleanup = (unregisterAll: () => void): void => {
  objectSelectionUnregisterAll.push(unregisterAll)
  // E2E：`?object-test=1` 时暴露"注销所有 Provider"（含真实 AI Provider），验证在途请求失效。
  if (new URLSearchParams(window.location.search).get('object-test') !== '1') return
  ;(window as unknown as { __canvasforgeObjectTest?: { unregisterAll(): void } }).__canvasforgeObjectTest = {
    unregisterAll: () => { for (const unregister of [...objectSelectionUnregisterAll].reverse()) unregister() },
  }
}
const objectSelectionMockPlugin = createObjectSelectionMockPlugin({
  enabled: new URLSearchParams(window.location.search).get('object-provider') !== 'none',
  onRegistered: registerObjectSelectionTestCleanup,
})
// 稳定引用：EditorWorkspace 以 `plugins` 数组身份作为 plugin host 重启依赖；
// 若每次渲染创建新数组，会在任何 state 更新时反复 stop/start 所有插件（曾导致
// Mask Editor/Channels 面板在其它 E2E 里间歇性丢失）。
// E3-AI-01：AI 抠图 Mock Provider 仅在实验室注册；`?ai=off` 为"无 Provider"离线路径。
const aiCutoutParams = new URLSearchParams(window.location.search)
if (aiCutoutParams.get('ai') !== 'off') {
  registerMockAiCutoutProviders()
}


const PLAYGROUND_PLUGINS = [objectSelectionMockPlugin]
/**
 * Playground 与 Editor 共用**同一个** i18n 实例，因此语言切换时横幅、实验室与画布同时生效。
 * `?locale=`（规范 §5 允许的 URL/query 固定方式）只作为**宿主注入**；缺省时按规范 §2 的协商链
 * 走浏览器 locale → 默认 `zh-CN`。任何一条路径都**不写** `canvasforge.editor.locale` 用户偏好。
 */
const i18n = createI18n({ locale: readPlaygroundLocale(window.location.search) })

/**
 * 稳定引用：`useWorkspaceLayout` 把 storage 的身份当作「读取已保存布局」effect 的依赖。
 * 若在 render 里 `createBrowserLayoutStorage(localStorage)`，每次渲染都会换身份、
 * 重新加载一次存储并覆盖掉用户刚拖出来的布局。
 */
const playgroundLayoutStorage = createBrowserLayoutStorage(resolveLocalStorage())

/**
 * 沙箱 iframe、禁用存储的浏览器里，读 `window.localStorage` 本身就抛 SecurityError。
 * 在模块顶层摸它，整个 Playground 会在 import 阶段崩掉；降级成一次性内存实现，
 * 布局照旧能用，只是不跨刷新。
 */
function resolveLocalStorage(): Storage {
  try {
    return window.localStorage
  } catch (error) {
    console.warn('[canvasforge] localStorage 不可用，布局不跨刷新保存', error)
    const data = new Map<string, string>()
    return {
      get length(): number { return data.size },
      clear(): void { data.clear() },
      getItem(key: string): string | null { return data.get(key) ?? null },
      key(index: number): string | null { return [...data.keys()][index] ?? null },
      removeItem(key: string): void { data.delete(key) },
      setItem(key: string, value: string): void { data.set(key, value) },
    }
  }
}

/** 引擎横幅：引擎名与处理器说明同样走 i18n，并承载语言切换入口（在实验室之外，见 PlaygroundLocalePicker）。 */
function PlaygroundEngineBanner({
  locale,
  onLocaleChange,
  projectBar,
}: {
  locale: string
  onLocaleChange(locale: string): void
  projectBar?: React.ReactNode
}): React.ReactNode {
  const { t } = useI18n()
  return (
    <div className="canvasforge-playground-engine-banner" data-canvasforge-region="engine-experiment">
      <span>{t('editor.playground.banner.leafer')}</span>
      {selection.runtimeState === 'wasm' && <small>{t('editor.playground.banner.processor')}</small>}
      {projectBar}
      <PlaygroundLocalePicker locale={locale} onLocaleChange={onLocaleChange} />
    </div>
  )
}

function PlaygroundApp(): React.ReactNode {
  const [scenario, setScenario] = useState<PlaygroundScenarioId>('cutout')
  const [resetKey, setResetKey] = useState(0)
  const [diagnostic, setDiagnostic] = useState<EditorDiagnostic>()
  const [importedDocument, setImportedDocument] = useState<EditorDocument>()
  const [hdrNotice, setHdrNotice] = useState(false)
  const [opfsCache, setOpfsCache] = useState<{ supported: boolean | null; entries: readonly OpfsProjectEntry[]; totalBytes: number; busy: boolean }>({ supported: null, entries: [], totalBytes: 0, busy: false })
  const opfsSupportRef = useRef<boolean | null>(null)
  const [projectDirty, setProjectDirty] = useState(false)
  const [projectBusy, setProjectBusy] = useState(false)
  const [projectStatus, setProjectStatus] = useState<'idle' | 'saving' | 'opening' | 'saved' | 'opened'>('idle')
  const [projectError, setProjectError] = useState<{ code: string; message: string } | null>(null)
  const [projectNotice, setProjectNotice] = useState<string | null>(null)
  const [assetCache, setAssetCache] = useState<{ count: number; bytes: number }>({ count: 0, bytes: 0 })
  const [cacheEntries, setCacheEntries] = useState<readonly LocalAssetEntry[]>([])
  const [referencedKeys, setReferencedKeys] = useState<ReadonlySet<string>>(new Set())
  const [currentProjectKeys, setCurrentProjectKeys] = useState<ReadonlySet<string>>(new Set())
  const [sessionProtectedKeys, setSessionProtectedKeys] = useState<ReadonlySet<string>>(new Set())
  const [projectPreviewUrl, setProjectPreviewUrl] = useState<string | null>(null)
  const [projectExtras, setProjectExtras] = useState<ProjectExtras>()
  const [locale, setLocale] = useState(i18n.locale)
  // F3：状态来自**观测量**（处理器最近一次操作的结果）；这个 state 是把它推回渲染的桥。
  const [processorStatus, setProcessorStatus] = useState(processorStatusTracker.status)
  useEffect(() => {
    const listener = (): void => setProcessorStatus(processorStatusTracker.status)
    processorStatusListeners.add(listener)
    listener()
    return () => { processorStatusListeners.delete(listener) }
  }, [])
  const runtimeStatus = selectRuntimeStatus({
    requestedRuntime: selection.runtimeState,
    processorRequested: processor !== undefined,
    processorStatus,
  })
  const [editorDocument, alternateDocument] = useMemo(() => createPlaygroundDocuments(scenario), [scenario, resetKey])
  // 实验室按 fixture 的原样（SVG）运行：处理器边界的输入归一化（PROC-01）之后，
  // 载入时把 SVG 资产栅格化成 PNG 的规避已经不需要了，留着只会掩盖真实的 SVG 输入路径。
  const fixtureDocument = editorDocument
  // SELECT-MASK-OUTPUT-01：Selection→Mask「新文档」输出的宿主侧存储与切换。
  const [selectionOutputDocuments, setSelectionOutputDocuments] = useState<EditorDocument[]>([])
  const [selectionOutputDocumentId, setSelectionOutputDocumentId] = useState<string | null>(null)
  const baseActiveDocument = importedDocument ?? fixtureDocument
  const activeDocument = selectionOutputDocuments.find((entry) => entry.id === selectionOutputDocumentId) ?? baseActiveDocument
  const sessionProtectedRef = useRef<Set<string>>(new Set())
  const resetProtectionRef = useRef(false)
  const mergeSessionProtection = (document: EditorDocument, reset: boolean): void => {
    const keys = collectDocumentLocalAssetKeys(document)
    const next = reset ? new Set(keys) : new Set([...sessionProtectedRef.current, ...keys])
    sessionProtectedRef.current = next
    setSessionProtectedKeys(next)
  }

  // FIX-WAND-FULL-COMPOSITE：像素对拍探针（仅 `?wand-parity=1` 的实验室页面安装）。
  const activeDocumentRef = useRef(activeDocument)
  // layout effect：对拍探针在 commit 之后、事件/微任务之前就可能读这个 ref，
  // 用 useEffect 会留出一个能读到上一份文档的窗口。
  useLayoutEffect(() => {
    activeDocumentRef.current = activeDocument
  }, [activeDocument])
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('wand-parity')) return
    installWandParityProbe(() => activeDocumentRef.current)
  }, [])
  const currentDocumentRef = useRef<EditorDocument>(activeDocument)
  const baselineDocumentRef = useRef<EditorDocument>(activeDocument)
  /**
   * 逐文档脏标记：切换文档（选区→蒙版输出）时 activeDocument effect 会跑，
   * 若在那里无条件 `setProjectDirty(false)`，用户没保存的改动就被静默说成「未修改」。
   */
  const dirtyDocumentIdsRef = useRef<Set<string>>(new Set())
  /** 资产缓存快照签名：750ms 轮询内容没变时不要重渲染整棵工作台。 */
  const assetSnapshotSignatureRef = useRef('')
  // FIX-CANVASFORGE-UI：打开工程后 activeDocument effect 不得把 opened/preview/诊断重置为 idle。
  const openedDocumentRef = useRef<EditorDocument | undefined>(undefined)
  const preserveProjectNoticeRef = useRef(false)
  const initialLoadPendingRef = useRef(true)

  useEffect(() => {
    const reset = resetProtectionRef.current
    resetProtectionRef.current = false
    mergeSessionProtection(activeDocument, reset)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDocument])

  useEffect(() => {
    currentDocumentRef.current = activeDocument
    baselineDocumentRef.current = activeDocument
    initialLoadPendingRef.current = true
    const preserveNotice = preserveProjectNoticeRef.current
    preserveProjectNoticeRef.current = false
    // 打开工程会设置 importedDocument；本次 effect 是那次 setState 的副作用，
    // 保留 openProjectFile 写入的 status='opened'/preview/notices（否则会被立刻清成 idle）。
    if (openedDocumentRef.current === activeDocument) {
      openedDocumentRef.current = undefined
      return
    }
    setProjectDirty(dirtyDocumentIdsRef.current.has(activeDocument.id))
    setProjectStatus('idle')
    setProjectError(null)
    if (!preserveNotice) setProjectNotice(null)
    setProjectPreviewUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous)
      return null
    })
  }, [activeDocument])

  useEffect(() => {
    if (!projectDirty) return
    const handler = (event: BeforeUnloadEvent): void => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [projectDirty])

  useEffect(() => {
    installProjectIoTestApi()
  }, [])

  useEffect(() => {
    let cancelled = false
    const refresh = async (): Promise<void> => {
      const result = await getLocalAssetStore().listEntries()
      if (cancelled || !result.ok) return
      const entries = [...result.entries].sort((a, b) => b.updatedAt - a.updatedAt)
      applyAssetSnapshot(entries)
    }
    void refresh()
    const interval = window.setInterval(() => { void refresh() }, 750)
    return () => { cancelled = true; window.clearInterval(interval) }
  }, [])

  /**
   * 750ms 轮询会一遍遍返回同样内容；无条件 setState 会让整棵工作台每 750ms 重渲染一次，
   * 并重建 referencedKeys / Set 引用（面板 useMemo 全部失效）。内容没变就直接返回。
   */
  function applyAssetSnapshot(entries: readonly LocalAssetEntry[]): void {
    const currentKeys = collectDocumentLocalAssetKeys(currentDocumentRef.current)
    // JSON 编码而不是拼分隔符：key 里本来就可能出现 : | , #，拼起来会撞签名。
    const signature = JSON.stringify([
      entries.map((entry) => [entry.key, entry.updatedAt, entry.byteSize]),
      [...currentKeys].sort(),
      [...sessionProtectedRef.current].sort(),
    ])
    if (signature === assetSnapshotSignatureRef.current) return
    assetSnapshotSignatureRef.current = signature
    setCacheEntries(entries)
    setAssetCache({ count: entries.length, bytes: entries.reduce((sum, entry) => sum + entry.byteSize, 0) })
    setCurrentProjectKeys(currentKeys)
    setReferencedKeys(new Set([...currentKeys, ...sessionProtectedRef.current]))
  }

  async function refreshAssetCache(): Promise<void> {
    const result = await getLocalAssetStore().listEntries()
    if (!result.ok) throw new Error(result.error.message)
    applyAssetSnapshot([...result.entries].sort((a, b) => b.updatedAt - a.updatedAt))
  }

  async function deleteCacheKeys(keys: readonly string[]): Promise<void> {
    const result = await getLocalAssetStore().deleteKeys(keys, new Set([...collectDocumentLocalAssetKeys(currentDocumentRef.current), ...sessionProtectedRef.current]))
    if (!result.ok) throw new Error(result.error.message)
    await refreshAssetCache()
  }

  async function cleanUnreferencedCache(): Promise<void> {
    const entries = await getLocalAssetStore().listEntries()
    if (!entries.ok) throw new Error(entries.error.message)
    const protectedKeys = new Set([...collectDocumentLocalAssetKeys(currentDocumentRef.current), ...sessionProtectedRef.current])
    const unreferenced = filterUnreferencedEntries(entries.entries, protectedKeys)
    if (unreferenced.length === 0) return
    const result = await getLocalAssetStore().deleteKeys(unreferenced.map((entry) => entry.key), protectedKeys)
    if (!result.ok) throw new Error(result.error.message)
    await refreshAssetCache()
  }

  async function clearAssetCache(): Promise<void> {
    const result = await getLocalAssetStore().clearAll()
    if (!result.ok) return
    clearLocalAssetUrls()
    // 清空后要让下一次轮询真的写回状态，不能被旧签名挡住。
    assetSnapshotSignatureRef.current = ''
    setCacheEntries([])
    setAssetCache({ count: 0, bytes: 0 })
  }

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('opfs-test') === null) return
    ;(window as unknown as { __CANVASFORGE_OPFS_TEST__?: unknown }).__CANVASFORGE_OPFS_TEST__ = {
      readProject: (fileName?: string) => readOpfsProjectFile(fileName ?? (window as unknown as { __CANVASFORGE_OPFS_LAST_FILE__?: string }).__CANVASFORGE_OPFS_LAST_FILE__),
      clear: async (fileName?: string) => {
        const target = fileName ?? (window as unknown as { __CANVASFORGE_OPFS_LAST_FILE__?: string }).__CANVASFORGE_OPFS_LAST_FILE__
        if (target) await deleteOpfsProjectFile(target)
      },
      seedProject: async (fileName: string, bytesBase64: string) => {
        const root = await navigator.storage.getDirectory()
        const directory = await root.getDirectoryHandle('canvasforge-projects', { create: true })
        const handle = await directory.getFileHandle(fileName, { create: true })
        const stream = await handle.createWritable()
        const binary = atob(bytesBase64)
        const bytes = new Uint8Array(binary.length)
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
        await stream.write(bytes)
        await stream.close()
      },
      failNextWrite: () => {
        ;(window as unknown as { __CANVASFORGE_OPFS_FAIL_NEXT__?: boolean }).__CANVASFORGE_OPFS_FAIL_NEXT__ = true
      },
    }
    return () => { delete (window as unknown as { __CANVASFORGE_OPFS_TEST__?: unknown }).__CANVASFORGE_OPFS_TEST__ }
  }, [])

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('storage-test') !== '1') return
    const api = {
      getDocumentAssetSource: (layerId?: string) => {
        const document = currentDocumentRef.current
        const layer = layerId ? document.layers[layerId] : [...Object.values(document.layers)].reverse().find((entry) => entry.type === 'image')
        if (!layer || layer.type !== 'image') return undefined
        return document.assets[layer.assetId]?.source
      },
      failNextAssetWrite: () => { setLocalAssetWriteFailureForTest(true) },
      listStoreKeys: async () => {
        const result = await getLocalAssetStore().keys()
        return result.ok ? [...result.keys] : []
      },
      clearStore: async () => {
        const result = await getLocalAssetStore().clearAll()
        clearLocalAssetUrls()
        return result.ok
      },
    }
    ;(window as unknown as { __CANVASFORGE_STORAGE_TEST__?: typeof api }).__CANVASFORGE_STORAGE_TEST__ = api
    return () => { delete (window as unknown as { __CANVASFORGE_STORAGE_TEST__?: typeof api }).__CANVASFORGE_STORAGE_TEST__ }
  }, [])

  const documents = [...(importedDocument ? [importedDocument, alternateDocument] : [fixtureDocument, alternateDocument]), ...selectionOutputDocuments]
  const initialSelection = useMemo(() => Object.values(activeDocument.layers)
    .filter((layer) => layer.type === 'image' && layer.mask)
    .slice(0, 1)
    .map((layer) => layer.id), [activeDocument])

  async function importImage(file: File): Promise<void> {
    // 导入会整份换掉文档：与打开工程/复位/场景切换一样先确认，否则未保存改动会被静默丢掉。
    if (!confirmDiscardIfDirty()) return
    const bytes = new Uint8Array(await file.arrayBuffer())
    // 不信任 file.type / 扩展名：只有真实签名才能决定解码路径。
    // 标成 PNG 的 WebP 交给 Rust 解码，只会换回一个对用户没有意义的错误码。
    const format = detectImportFormat(bytes)
    if (!format) throw new Error(i18n.t('editor.playground.importUnsupportedFormat'))
    const jpeg = format.jpeg
    const mimeType = format.mimeType
    // JPEG：浏览器 Image 读尺寸（不依赖 WASM）；PNG 保持 Rust 解码尺寸。
    const ihdr = jpeg ? undefined : parsePngIhdr(bytes)
    // HDR-16BIT-01：16-bit 直接读 IHDR 尺寸；不要让 Rust 解码/重编码，原始 bytes 原样入库。
    const dimensions = jpeg
      ? await inspectImageWithBrowser(bytes, mimeType)
      : ihdr?.highBitDepth
        ? { width: ihdr.width, height: ihdr.height }
        : await inspectPngWithRust(bytes)
    let dataUrl: string | undefined
    let local: { key: string; mimeType: string; byteSize: number; checksum?: string } | undefined
    let fallbackCode: string | undefined
    if (bytes.length >= getLocalAssetThreshold()) {
      const stored = await getLocalAssetStore().putBlob(new Blob([bytes], { type: mimeType }), { mimeType })
      if (stored.ok) {
        local = { key: stored.key, mimeType, byteSize: stored.byteSize, ...(stored.checksum ? { checksum: stored.checksum } : {}) }
      } else {
        fallbackCode = stored.error.code
        dataUrl = bytesToDataUrl(bytes, mimeType)
      }
    } else {
      dataUrl = bytesToDataUrl(bytes, mimeType)
    }
    const selected = selectImportedImageSource({ byteSize: bytes.length, threshold: getLocalAssetThreshold(), mimeType, dataUrl: dataUrl ?? '', ...(local ? { local } : {}) })
    preserveProjectNoticeRef.current = Boolean(fallbackCode)
    setImportedDocument(createImportedPngDocument(file.name, dataUrl, dimensions.width, dimensions.height, mimeType, selected.source))
    setDiagnostic(undefined)
    setProjectExtras(undefined)
    dirtyDocumentIdsRef.current.clear()
    // 与 openProjectFile / 复位 / 场景切换一致：导入同样换掉选区输出文档，
    // 否则它们留在文档列表里却不再被 dirty 追踪。
    setSelectionOutputDocuments([])
    setSelectionOutputDocumentId(null)
    setProjectDirty(false)
    setProjectStatus('idle')
    setProjectError(null)
    setHdrNotice(Boolean(ihdr?.highBitDepth))
    setProjectNotice(fallbackCode ? i18n.t('editor.playground.localAssetFallback', { code: fallbackCode }) : null)
  }

  const refreshOpfsCache = useCallback(async (): Promise<void> => {
    setOpfsCache((current) => ({ ...current, busy: true }))
    try {
      let supported = opfsSupportRef.current
      if (supported === null) {
        supported = await probeOpfsWritable()
        opfsSupportRef.current = supported
      }
      if (!supported) {
        setOpfsCache({ supported: false, entries: [], totalBytes: 0, busy: false })
        return
      }
      const listed = await listOpfsProjectFiles()
      if (!listed.ok) {
        setOpfsCache({ supported: false, entries: [], totalBytes: 0, busy: false })
        return
      }
      setOpfsCache({ supported: true, entries: listed.entries, totalBytes: listed.totalBytes, busy: false })
    } catch {
      setOpfsCache({ supported: false, entries: [], totalBytes: 0, busy: false })
    }
  }, [])

  useEffect(() => { void refreshOpfsCache() }, [refreshOpfsCache])

  const deleteOpfsFile = useCallback(async (name: string): Promise<void> => {
    const result = await deleteOpfsProjectFile(name)
    if (!result.ok) setProjectNotice(i18n.t('editor.project.opfsCache.deleteFailed'))
    await refreshOpfsCache()
  }, [refreshOpfsCache])

  const clearOpfsCache = useCallback(async (): Promise<void> => {
    const result = await clearOpfsProjectFiles()
    if (!result.ok) setProjectNotice(i18n.t('editor.project.opfsCache.clearFailed'))
    await refreshOpfsCache()
  }, [refreshOpfsCache])

  function projectFailure(code: string, message: string): void {
    // 失败也要把状态从 saving/opening 收回来，否则工程条会一直挂着「保存中」。
    setProjectStatus('idle')
    setProjectError({ code, message })
    setProjectNotice(null)
  }

  function bridgeFailure(error: unknown): { code: string; message: string } {
    if (error instanceof ProjectIoBridgeError) return { code: error.code, message: error.message }
    if (error instanceof Error && error.name === 'AbortError') return { code: 'ABORTED', message: error.message }
    return { code: projectConfigurationErrorCode(), message: error instanceof Error ? error.message : String(error) }
  }

  function projectConfigurationErrorCode(): string {
    return selection.runtimeState === 'wasm' ? 'PACK_FAILED' : 'CODEC_UNAVAILABLE'
  }

  function localizeProjectNotice(code: string): string {
    return i18n.t(projectErrorNoticeKey(code))
  }

  function confirmDiscardIfDirty(): boolean {
    if (!projectDirty) return true
    return window.confirm(i18n.t('editor.project.confirmDiscard'))
  }

  function safeProjectFilename(asCopy: boolean): string {
    const name = (currentDocumentRef.current.metadata?.name as string | undefined) ?? 'project'
    const safe = name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'project'
    return `${safe}${asCopy ? '-copy' : ''}.mopng`
  }

  function downloadProject(bytes: Uint8Array | Blob, asCopy: boolean): void {
    const blob = bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart], { type: 'application/x-mopng' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = safeProjectFilename(asCopy)
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
  }

  async function saveProject(asCopy: boolean): Promise<void> {
    if (projectBusy) return
    setProjectBusy(true)
    setProjectStatus('saving')
    setProjectError(null)
    setProjectNotice(null)
    try {
      if (selection.runtimeState !== 'wasm' || !processor) {
        projectFailure('CODEC_UNAVAILABLE', 'Rust/WASM project codec is unavailable')
        return
      }
      const document = currentDocumentRef.current
      const exported = await exportDocumentPng({ document, processor })
      if (!exported.ok) {
        projectFailure(exported.error === 'missing-assets' ? 'MISSING_ASSET' : 'CODEC_UNAVAILABLE', exported.detail ?? exported.error)
        return
      }
      const previewBytes = new Uint8Array(await exported.blob.arrayBuffer())
      const bridge = await loadPlaygroundProjectIo()
      const hasLocalAssets = Object.values(document.assets).some((asset) => asset.source.kind === 'local')
      const hasPluginData = Object.keys(projectExtras?.pluginData ?? {}).length > 0
      let bytes: Uint8Array
      // 流式/一次性保存都可能产生 notices；在分支外持有，避免流式分支读取未定义变量。
      let notices: readonly { readonly code: string }[] = []
      let opfsFile: Blob | undefined
      let opfsFallback = false
      if (hasLocalAssets && !hasPluginData) {
        const plan = createPackPlan(document, projectExtras, previewBytes)
        const params = new URLSearchParams(window.location.search)
        const opfsTest = params.get('opfs-test')
        const opfsRequested = params.get('opfs') !== 'off'
        if (opfsRequested && opfsAvailable()) {
          let opened: Awaited<ReturnType<typeof openOpfsProjectWriter>> | undefined
          try {
            const failNext = (window as unknown as { __CANVASFORGE_OPFS_FAIL_NEXT__?: boolean }).__CANVASFORGE_OPFS_FAIL_NEXT__ === true
            delete (window as unknown as { __CANVASFORGE_OPFS_FAIL_NEXT__?: boolean }).__CANVASFORGE_OPFS_FAIL_NEXT__
            opened = await openOpfsProjectWriter(document.id, { ...(opfsTest === 'fail' || failNext ? { failWriteAt: 2 } : {}) })
            if (!opened) opfsFallback = true
            if (opened) {
              await packProjectStreamingToOpfs(plan, { store: getLocalAssetStore(), bridge, writer: opened.writer })
              opfsFile = await opened.handle.getFile()
              // 保留 canvasforge-projects/ 下的最近保存文件；用户可从同一目录再次读取/清理。
              if (opfsTest === '1') {
                ;(window as unknown as { __CANVASFORGE_OPFS_LAST_FILE__?: string }).__CANVASFORGE_OPFS_LAST_FILE__ = opened.fileName
              }
            }
          } catch (error) {
            // 回退是设计内行为，但不能静默：真实异常（OPFS 配额、句柄失效）要留在控制台。
            console.warn('[canvasforge] OPFS 写入失败，回退为普通下载', error)
            opfsFallback = true
            if (opened) {
              // 只清理本次临时文件；绝不删除已有的目标工程文件。
              try { await opened.writer.abort() } catch { /* already cleaned */ }
            }
          }
        } else {
          opfsFallback = opfsRequested
        }
        if (opfsFile) {
          bytes = new Uint8Array()
        } else {
          const streamed = await packProjectStreaming(plan, { store: getLocalAssetStore(), bridge })
          bytes = streamed.bytes
          // StreamingPackResult 没有 notices 通道（缺资产是 MISSING_ASSET 抛出），
          // 这里只能报 OPFS 回退；等流式打包有了诊断通道再合并。
          notices = opfsFallback ? [{ code: 'OPFS_FALLBACK' }] : []
        }
      } else {
        const built = await buildPackRequestAsync(document, projectExtras, previewBytes, new Date(), { resolveLocalAsset: (key) => getLocalAssetStore().getBlob(key) })
        if (!built.ok) {
          projectFailure(built.code, built.message)
          return
        }
        notices = built.notices
        bytes = await bridge.pack(built.request)
      }
      downloadProject(opfsFile ?? bytes, asCopy)
      // 基线必须是这次真正打包的那份文档：保存过程中文档还能继续被编辑。
      if (currentDocumentRef.current === document) {
        baselineDocumentRef.current = document
        dirtyDocumentIdsRef.current.delete(document.id)
        setProjectDirty(false)
      } else if (currentDocumentRef.current.id === document.id) {
        // 同一文档在打包期间又被编辑：新基线是打包出去的那份，之后的改动继续算 dirty。
        baselineDocumentRef.current = document
        dirtyDocumentIdsRef.current.add(document.id)
        setProjectDirty(true)
      }
      // 打包期间已切到别的文档：这次保存的文档是干净的，但当前文档的基线与脏标记不能动。
      setProjectStatus('saved')
      if (opfsFile) void refreshOpfsCache()
      if (notices.some((notice) => notice.code === 'OPFS_FALLBACK')) setProjectNotice(i18n.t('editor.project.opfsFallback'))
      else if (notices.length > 0) setProjectNotice(localizeProjectNotice(notices[0]!.code))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message.startsWith('MISSING_ASSET')) {
        projectFailure('MISSING_ASSET', message)
      } else {
        const failure = bridgeFailure(error)
        projectFailure(failure.code, failure.message)
      }
    } finally {
      setProjectBusy(false)
    }
  }

  async function requestOpenProject(): Promise<boolean> {
    if (projectBusy) return false
    if (selection.runtimeState !== 'wasm' || !processor) {
      projectFailure('CODEC_UNAVAILABLE', 'Rust/WASM project codec is unavailable')
      return false
    }
    return confirmDiscardIfDirty()
  }

  async function openProjectFile(file: File): Promise<void> {
    if (projectBusy) return
    setProjectBusy(true)
    setProjectStatus('opening')
    setProjectError(null)
    setProjectNotice(null)
    try {
      if (selection.runtimeState !== 'wasm') {
        projectFailure('CODEC_UNAVAILABLE', 'Rust/WASM project codec is unavailable')
        return
      }
      const bytes = new Uint8Array(await file.arrayBuffer())
      const bridge = await loadPlaygroundProjectIo()
      const result = await bridge.unpack(bytes)
      if (!result.ok) {
        projectFailure(result.error.code, result.error.message)
        if (result.preview) {
          setProjectPreviewUrl((previous) => {
            if (previous) URL.revokeObjectURL(previous)
            return URL.createObjectURL(new Blob([base64ToBytes(result.preview!.bytesBase64) as BlobPart], { type: 'image/png' }))
          })
        }
        if (result.diagnostics && result.diagnostics.length > 0) {
          setProjectNotice(localizeProjectNotice(result.diagnostics[0]!.code))
        }
        return
      }
      const applied = await applyUnpackedProjectAsync(result, {
        threshold: getLocalAssetThreshold(),
        putLocalAsset: async (blob, meta) => {
          const stored = await getLocalAssetStore().putBlob(blob, meta)
          return stored.ok ? { key: stored.key, byteSize: stored.byteSize, ...(stored.checksum ? { checksum: stored.checksum } : {}) } : undefined
        },
      })
      if (!applied.ok) {
        projectFailure(applied.code, applied.message)
        return
      }
      setHdrNotice(documentHasHighBitDepthAsset(applied.document))
      baselineDocumentRef.current = applied.document
      openedDocumentRef.current = applied.document
      // 打开新工程后旧的选区输出文档不再属于当前工程，留着会污染文档列表。
      setSelectionOutputDocuments([])
      setSelectionOutputDocumentId(null)
      dirtyDocumentIdsRef.current.clear()
      resetProtectionRef.current = true
      setImportedDocument(applied.document)
      setProjectExtras(applied.extras)
      setProjectDirty(false)
      setProjectStatus('opened')
      if (applied.notices.length > 0) setProjectNotice(localizeProjectNotice(applied.notices[0]!.code))
      setProjectPreviewUrl((previous) => {
        if (previous) URL.revokeObjectURL(previous)
        return applied.preview
          ? URL.createObjectURL(new Blob([base64ToBytes(applied.preview.bytesBase64) as BlobPart], { type: 'image/png' }))
          : null
      })
      setResetKey((key) => key + 1)
    } catch (error) {
      const failure = bridgeFailure(error)
      projectFailure(failure.code, failure.message)
    } finally {
      setProjectBusy(false)
    }
  }

  function handlePlaygroundReset(): void {
    if (!confirmDiscardIfDirty()) return
    setHdrNotice(false)
    resetProtectionRef.current = true
    setImportedDocument(undefined)
    setProjectExtras(undefined)
    setSelectionOutputDocuments([])
    setSelectionOutputDocumentId(null)
    dirtyDocumentIdsRef.current.clear()
    setProjectDirty(false)
    setProjectStatus('idle')
    setProjectError(null)
    setProjectNotice(null)
    setProjectPreviewUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous)
      return null
    })
    setResetKey((key) => key + 1)
    setDiagnostic(undefined)
  }

  function handleScenarioChange(next: typeof scenario): void {
    if (next === scenario) return
    if (!confirmDiscardIfDirty()) return
    setHdrNotice(false)
    resetProtectionRef.current = true
    setImportedDocument(undefined)
    setProjectExtras(undefined)
    setSelectionOutputDocuments([])
    setSelectionOutputDocumentId(null)
    dirtyDocumentIdsRef.current.clear()
    setProjectDirty(false)
    setProjectStatus('idle')
    setProjectError(null)
    setProjectNotice(null)
    setProjectPreviewUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous)
      return null
    })
    setScenario(next)
    setDiagnostic(undefined)
  }

  return (
    <I18nProvider i18n={i18n} locale={locale} onLocaleChange={setLocale}>
      <div className="canvasforge-playground-shell" data-canvasforge-playground-engine={selection.id} data-canvasforge-playground-runtime={selection.runtimeState} data-canvasforge-playground-fixture-format={selection.runtimeState === 'wasm' ? 'svg' : 'native'} data-canvasforge-playground-locale={locale}>
        <PlaygroundEngineBanner
          locale={locale}
          onLocaleChange={setLocale}
          projectBar={(
            <PlaygroundProjectBar
              dirty={projectDirty}
              busy={projectBusy}
              status={projectStatus}
              error={projectError}
              notice={projectNotice}
              previewUrl={projectPreviewUrl}
              onSave={() => { void saveProject(false) }}
              onSaveAs={() => { void saveProject(true) }}
              onRequestOpen={requestOpenProject}
              onFileSelected={(file) => { void openProjectFile(file) }}
              assetCache={assetCache}
              cacheEntries={cacheEntries}
              referencedKeys={referencedKeys}
              currentProjectKeys={currentProjectKeys}
              sessionProtectedKeys={sessionProtectedKeys}
              onClearAssetCache={() => { void clearAssetCache() }}
              onDeleteCacheKeys={deleteCacheKeys}
              onCleanUnreferenced={cleanUnreferencedCache}
              onRefreshCache={() => { void refreshAssetCache() }}
              opfsCache={opfsCache}
              onRefreshOpfs={() => { void refreshOpfsCache() }}
              onDeleteOpfsFile={(name) => { void deleteOpfsFile(name) }}
              onClearOpfs={() => { void clearOpfsCache() }}
            />
          )}
        />
        <EditorWorkspace
          key={`${scenario}-${resetKey}-${importedDocument?.id ?? 'fixture'}`}
          engineFactory={engineFactory}
          processor={processor}
          plugins={PLAYGROUND_PLUGINS}
          document={activeDocument}
          initialSelection={initialSelection}
          documents={documents}
          onRequestNewDocument={(created) => {
            setSelectionOutputDocuments((previous) => [...previous, created])
            setSelectionOutputDocumentId(created.id)
          }}
          layoutStorage={playgroundLayoutStorage}
          onDiagnostic={setDiagnostic}
          onDocumentChange={(next) => {
            currentDocumentRef.current = next
            const reset = resetProtectionRef.current
            resetProtectionRef.current = false
            mergeSessionProtection(next, reset)
            // 只有「正在编辑的文档恰好就是基线」才算干净：工作台重新挂载时会拿初始文档
            // 再触发一次 onDocumentChange，若此时用户其实停在别的文档上，直接删脏标记
            // 会把基线文档未保存的改动说成已保存。
            if (next === baselineDocumentRef.current && next.id === activeDocument.id) {
              dirtyDocumentIdsRef.current.delete(next.id)
              setProjectDirty(false)
              return
            }
            if (initialLoadPendingRef.current) {
              initialLoadPendingRef.current = false
              try {
                if (JSON.stringify(next) === JSON.stringify(baselineDocumentRef.current)) {
                  dirtyDocumentIdsRef.current.delete(next.id)
                  setProjectDirty(false)
                  return
                }
              } catch {
                // 序列化失败时保守标记 dirty。
              }
            }
            dirtyDocumentIdsRef.current.add(next.id)
            setProjectDirty(true)
            setProjectStatus('idle')
          }}
          i18n={i18n}
          locale={locale}
        />
        <PlaygroundLab
          scenario={scenario}
          runtimeStatus={runtimeStatus}
          processorKind={processorRequested ? 'wasm' : 'none'}
          diagnostic={diagnostic}
          hdrNotice={hdrNotice ? i18n.t('editor.playground.hdrNotice') : undefined}
          onScenarioChange={handleScenarioChange}
          onImportPng={importImage}
          onReset={handlePlaygroundReset}
        />
      </div>
    </I18nProvider>
  )
}

function documentHasHighBitDepthAsset(document: EditorDocument): boolean {
  return Object.values(document.assets).some((asset) => asset.source.kind === 'data' && parsePngIhdrFromDataUrl(asset.source.data)?.highBitDepth === true)
}

/** 只按真实签名判定格式（PNG magic / JPEG SOI），不信扩展名与 file.type。 */
function detectImportFormat(bytes: Uint8Array): { mimeType: 'image/png' | 'image/jpeg'; jpeg: boolean } | undefined {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { mimeType: 'image/png', jpeg: false }
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: 'image/jpeg', jpeg: true }
  }
  return undefined
}

async function inspectImageWithBrowser(bytes: Uint8Array, mimeType: string): Promise<{ width: number; height: number }> {
  // Uint8Array<ArrayBufferLike> 不是 BlobPart：拷进一个确定 ArrayBuffer 支撑的视图。
  const blob = new Blob([new Uint8Array(bytes)], { type: mimeType })
  const url = URL.createObjectURL(blob)
  try {
    const image = new globalThis.Image()
    image.src = url
    await image.decode()
    if (image.naturalWidth <= 0 || image.naturalHeight <= 0) throw new Error('Image dimensions are unavailable')
    return { width: image.naturalWidth, height: image.naturalHeight }
  } finally {
    URL.revokeObjectURL(url)
  }
}

function bytesToDataUrl(bytes: Uint8Array, mimeType = 'image/png'): string {
  const parts: string[] = []
  const chunkSize = 24_576 // multiple of three, so independently encoded chunks concatenate safely
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length))
    let binary = ''
    for (let index = 0; index < chunk.length; index += 1) binary += String.fromCharCode(chunk[index]!)
    parts.push(btoa(binary))
  }
  return `data:${mimeType};base64,${parts.join('')}`
}

const rootElement = document.getElementById('root')!
createRoot(rootElement).render(<PlaygroundApp />)
