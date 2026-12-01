import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, relative, resolve } from 'node:path'
import type { Plugin } from 'vite'

/**
 * FIX-LAB-01（§1 遗留观察）：**陈旧 WASM 保护**。
 *
 * 事实：`experiments/rust-wasm-image-processor/generated/` 是 gitignored 的构建产物。验收时若不重建，
 * 就会跑到缺 MASK-03 变更的旧 WASM（主树曾出现 26 184 050 B 的 10-12 旧产物 vs 重建后
 * 26 191 550 B / `050c3fe1…`），而**表面上一切正常** —— 与 LAB-01 修的"实验室掩盖真实路径"同类。
 *
 * 保护策略（按 Lead 裁定：**确定性优先**、不做"mtime 差异 ⇒ 硬报错"）：
 *  1. `vite dev`（serve）/ `vite build`：**只有当产物比 Rust 源码旧、或没有"已同步"标记时才重建**；
 *     标记（`.canvasforge-wasm-synced.json`）由守卫在**本轮产物被拷进 `dist` 之后**（`closeBundle`）
 *     才写入，这样它既不会被 Vite 清空 `outDir` 抹掉，也不会抢先"自证已同步"；
 *  2. 标记里的 `sourcesSha256` 取自**源码内容**（与 mtime 无关）。源码变更（内容哈希变）⇒ 重建；
 *     源码没变而 mtime 因 `git checkout`/`cp -R` 被刷新 ⇒ 标记仍然拦住重建 ——
 *     这正是"mtime 硬判"会误报、而本方案不会的场景；
 *  3. `cargo` 不可用或重建失败 ⇒ **大声警告并继续**（不让纯前端构建挂掉），并打印重建命令；
 *  4. **只有产物缺失**才硬报错；
 *  5. `vite preview` 只服务 dist，**不重建**；
 *  6. `CANVASFORGE_SKIP_WASM_REBUILD=1` 显式跳过。
 */

/** 产物相对编辑器根目录的路径（与 `build-wasm.mjs` 的 out-dir/out-name 对齐）。 */
export const WASM_ARTIFACT_RELATIVE_PATH = 'experiments/rust-wasm-image-processor/generated/rust_wasm_processor_bg.wasm'
/** 构建入口（`experiments/**` 只读调用，不修改其内容）。 */
export const WASM_BUILD_SCRIPT_RELATIVE_PATH = 'experiments/rust-wasm-image-processor/scripts/build-wasm.mjs'
/** 同步标记：写在**已 gitignored** 的 `playground/dist/` 里（派生数据，不该进版本库）。 */
export const WASM_SYNC_MARKER_RELATIVE_PATH = 'playground/dist/.canvasforge-wasm-synced.json'
/** Rust 源码根（哈希输入）。 */
export const RUST_SOURCE_RELATIVE_DIR = 'experiments/rust-wasm-image-processor/rust-processor'
/** 显式跳过重建（例如只想验证纯前端构建、或离线环境）。 */
export const SKIP_REBUILD_ENV = 'CANVASFORGE_SKIP_WASM_REBUILD'

export interface WasmSyncMarker {
  /** 写入时间（ISO，仅供诊断阅读）。 */
  syncedAt: string
  /** 当时 Rust 源码 + `Cargo.toml` 的内容哈希。 */
  sourcesSha256: string
  /** 当时产物 SHA-256（诊断用；不作为跳过条件）。 */
  artifactSha256: string
}

/** `current`：产物不旧于源码且标记命中 ⇒ 可直接使用；其余取值都表示"不可信，需要重建/确认"。 */
export type WasmArtifactState = 'current' | 'missing' | 'sources-changed' | 'no-marker' | 'artifact-older'

export interface WasmArtifactInspection {
  state: WasmArtifactState
  artifactPath: string
  markerPath: string
  artifactBytes: number
  /** 产物是否不旧于最新 Rust 源码（mtime 粗判，**只用于决定"要不要重建"**）。 */
  artifactNewerThanSources: boolean
  marker: WasmSyncMarker | undefined
  currentSourcesSha256: string
}

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function collectSourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      // `target/` 里是 cargo 中间产物（含同名 wasm），不是源码。
      if (entry.name === 'target') return []
      return collectSourceFiles(path)
    }
    return entry.isFile() && (entry.name.endsWith('.rs') || entry.name === 'Cargo.toml') ? [path] : []
  })
}

/** 源码**内容**哈希：文件名 + 内容，排序后哈希 ⇒ 顺序稳定、与 mtime 无关。 */
export function hashRustSources(root: string): string {
  const directory = resolve(root, RUST_SOURCE_RELATIVE_DIR)
  const files = collectSourceFiles(directory)
    .map((path) => ({ name: relative(directory, path).split('\\').join('/'), path }))
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
  const hash = createHash('sha256')
  for (const file of files) {
    hash.update(file.name)
    hash.update('\0')
    hash.update(readFileSync(file.path))
    hash.update('\0')
  }
  return hash.digest('hex')
}

function newestSourceMtimeMs(root: string): number {
  const directory = resolve(root, RUST_SOURCE_RELATIVE_DIR)
  return collectSourceFiles(directory).reduce((newest, path) => Math.max(newest, statSync(path).mtimeMs), 0)
}

function readMarker(path: string): WasmSyncMarker | undefined {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<WasmSyncMarker>
    if (typeof parsed.sourcesSha256 !== 'string') return undefined
    return {
      syncedAt: typeof parsed.syncedAt === 'string' ? parsed.syncedAt : 'unknown',
      sourcesSha256: parsed.sourcesSha256,
      artifactSha256: typeof parsed.artifactSha256 === 'string' ? parsed.artifactSha256 : 'unknown',
    }
  } catch {
    return undefined
  }
}

export function inspectWasmArtifact(root: string): WasmArtifactInspection {
  const artifactPath = resolve(root, WASM_ARTIFACT_RELATIVE_PATH)
  const markerPath = resolve(root, WASM_SYNC_MARKER_RELATIVE_PATH)
  const artifactExists = existsSync(artifactPath)
  const marker = readMarker(markerPath)
  const currentSourcesSha256 = hashRustSources(root)
  if (!artifactExists) {
    return { state: 'missing', artifactPath, markerPath, artifactBytes: 0, artifactNewerThanSources: false, marker, currentSourcesSha256 }
  }
  const artifactBytes = statSync(artifactPath).size
  const artifactNewerThanSources = statSync(artifactPath).mtimeMs >= newestSourceMtimeMs(root)
  if (marker === undefined) {
    // 没有任何"已同步"证据：mtime 只能证明"看起来新"，不足以声称与源码一致。
    return {
      state: artifactNewerThanSources ? 'no-marker' : 'artifact-older',
      artifactPath, markerPath, artifactBytes, artifactNewerThanSources, marker, currentSourcesSha256,
    }
  }
  if (marker.sourcesSha256 !== currentSourcesSha256) {
    // 源码**内容**变了（与 mtime 无关）⇒ 产物必然与源码不一致。
    return { state: 'sources-changed', artifactPath, markerPath, artifactBytes, artifactNewerThanSources, marker, currentSourcesSha256 }
  }
  // 源码内容与标记一致；再看产物本身有没有被改动过（例如被截断/手工替换）。
  if (sha256File(artifactPath) !== marker.artifactSha256) {
    return { state: 'no-marker', artifactPath, markerPath, artifactBytes, artifactNewerThanSources, marker, currentSourcesSha256 }
  }
  if (!artifactNewerThanSources) {
    // 源码内容未变，但产物 mtime 早于源码：这是"源码改回原样"之类的时序痕迹，保守重建。
    return { state: 'artifact-older', artifactPath, markerPath, artifactBytes, artifactNewerThanSources, marker, currentSourcesSha256 }
  }
  return { state: 'current', artifactPath, markerPath, artifactBytes, artifactNewerThanSources, marker, currentSourcesSha256 }
}

/** 写入"已同步"标记。**只允许在 `decideSyncMarkerWrite` 判定 `write === true` 时调用** ——
 *  它永远记录**真实产物哈希**，不再有"跳过产物哈希"的旁路（那正是 FIX-LAB-02 的漏洞）。 */
export function writeWasmSyncMarker(root: string): WasmSyncMarker {
  const artifactPath = resolve(root, WASM_ARTIFACT_RELATIVE_PATH)
  const marker: WasmSyncMarker = {
    syncedAt: new Date().toISOString(),
    sourcesSha256: hashRustSources(root),
    artifactSha256: sha256File(artifactPath),
  }
  const markerPath = resolve(root, WASM_SYNC_MARKER_RELATIVE_PATH)
  mkdirSync(dirname(markerPath), { recursive: true })
  writeFileSync(markerPath, `${JSON.stringify(marker, null, 2)}\n`)
  return marker
}

/** 人类可读的状态（日志/警告用）。 */
export function describeWasmArtifactState(state: WasmArtifactState): string {
  switch (state) {
    case 'current': return 'current (artifact matches the recorded Rust source hash)'
    case 'missing': return 'missing'
    case 'sources-changed': return 'stale (Rust sources changed since the artifact was built)'
    case 'artifact-older': return 'stale (artifact is older than the Rust sources)'
    case 'no-marker': return 'unverified (no sync marker for this artifact)'
  }
}

export interface RebuildWasmResult {
  status: 'rebuilt' | 'failed' | 'skipped'
  message: string
}

/**
 * 重建产物。`cargo` 不可用或构建失败都**不抛错**（返回 `failed`），由调用方决定是警告还是报错。
 * `log` 只用于转发 cargo/wasm-bindgen 的**原始**输出，不加任何前缀。
 */
export function rebuildWasmArtifact(root: string, options: { log?: (message: string) => void } = {}): RebuildWasmResult {
  const log = options.log ?? ((): void => undefined)
  const script = resolve(root, WASM_BUILD_SCRIPT_RELATIVE_PATH)
  if (!existsSync(script)) return { status: 'failed', message: `WASM build script not found: ${WASM_BUILD_SCRIPT_RELATIVE_PATH}` }
  const probe = spawnSync('cargo', ['--version'], { cwd: root, encoding: 'utf8' })
  if (probe.error || probe.status !== 0) {
    return {
      status: 'failed',
      message: `cargo is unavailable (${probe.error?.message ?? `exit ${probe.status}`}); skipping WASM rebuild`,
    }
  }
  const build = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8' })
  if (build.stdout) log(build.stdout.trimEnd())
  if (build.stderr) log(build.stderr.trimEnd())
  if (build.status !== 0) {
    return { status: 'failed', message: `WASM rebuild failed (exit ${build.status}): ${build.error?.message ?? 'see build output above'}` }
  }
  if (!existsSync(resolve(root, WASM_ARTIFACT_RELATIVE_PATH))) {
    return { status: 'failed', message: 'WASM rebuild reported success but the artifact is still missing' }
  }
  return { status: 'rebuilt', message: `rebuilt ${WASM_ARTIFACT_RELATIVE_PATH}` }
}

export interface WasmFreshnessGuardOptions {
  /** 编辑器根目录（`playground/vite.config.ts` 的 root 是 `playground/`，其上一级就是编辑器根）。 */
  root: string
  /** 是否重建（`vite preview` 传 false：只服务 dist，重建无意义）。 */
  rebuild: boolean
  /** 跳过重建（`CANVASFORGE_SKIP_WASM_REBUILD=1`）。 */
  skipRebuild?: boolean
  log?(message: string): void
  warn?(message: string): void
}

export interface WasmFreshnessGuardResult {
  /** 构建可否继续：只有"产物缺失"为 false。 */
  ok: boolean
  /** 运行**开始时**的状态（写标记决策要用它判断"本来就已经是 current"）。 */
  initial: WasmArtifactState
  /** 守卫结束时的状态。 */
  state: WasmArtifactState
  /** 本轮是否真的**重建成功**（`build-wasm.mjs` 退出 0 且产物落盘）。 */
  rebuilt: boolean
  /** 结束时产物是否不旧于 Rust 源码（刚重建完必然为 true）。 */
  artifactNewerThanSources: boolean
  detail: string
}

/**
 * 构建/开发前保真守卫（**同步**，Vite 插件钩子可直接用）。
 *
 * `options.log` 会把"守卫自己的诊断"与"cargo/wasm-bindgen 的原始输出"混在同一个出口里，
 * 因此守卫自己的消息自带 `[wasm-guard]` 前缀。
 */
export function runWasmFreshnessGuard(options: WasmFreshnessGuardOptions): WasmFreshnessGuardResult {
  const raw = options.log ?? ((): void => undefined)
  const log = (message: string): void => raw(`[wasm-guard] ${message}`)
  const warn = options.warn ?? raw
  const before = inspectWasmArtifact(options.root)
  const beforeDescription = describeWasmArtifactState(before.state)
  const base = { initial: before.state, artifactNewerThanSources: before.artifactNewerThanSources }

  if (before.state === 'current') {
    log(`Rust/WASM artifact is current: sources and artifact both match the recorded marker (${before.marker?.syncedAt ?? 'unknown'})`)
    return { ok: true, ...base, state: 'current', rebuilt: false, detail: 'current' }
  }

  if (before.state === 'missing' && !options.rebuild) {
    return { ok: false, ...base, state: 'missing', rebuilt: false, detail: `artifact missing at ${WASM_ARTIFACT_RELATIVE_PATH}` }
  }

  if (!options.rebuild) {
    // preview 只服务已有 dist；只说明状态，不重建。
    log(`Rust/WASM artifact state: ${beforeDescription} (preview does not rebuild it)`)
    return { ok: true, ...base, state: before.state, rebuilt: false, detail: beforeDescription }
  }

  if (options.skipRebuild) {
    warn(`[wasm-guard] ${SKIP_REBUILD_ENV}=1: skipping the WASM rebuild; artifact state is "${beforeDescription}". `
      + `Run: node ${WASM_BUILD_SCRIPT_RELATIVE_PATH}`)
    return { ok: before.state !== 'missing', ...base, state: before.state, rebuilt: false, detail: `skipped (${beforeDescription})` }
  }

  warn(`[wasm-guard] Rust/WASM artifact is "${beforeDescription}" ⇒ rebuilding before this run `
    + `(set ${SKIP_REBUILD_ENV}=1 to skip).`)
  const rebuild = rebuildWasmArtifact(options.root, { log: raw })
  if (rebuild.status === 'failed') {
    warn(`[wasm-guard] ${rebuild.message}. Continuing with the existing artifact state "${beforeDescription}"; `
      + `rebuild manually with: node ${WASM_BUILD_SCRIPT_RELATIVE_PATH}`)
  }
  const after = inspectWasmArtifact(options.root)
  if (after.state === 'missing') {
    return { ok: false, ...base, state: 'missing', rebuilt: rebuild.status === 'rebuilt', detail: `artifact missing at ${WASM_ARTIFACT_RELATIVE_PATH} (${rebuild.message})` }
  }
  log(`Rust/WASM artifact refreshed: ${beforeDescription} → ${describeWasmArtifactState(after.state)}`)
  return {
    ok: true,
    initial: before.state,
    state: after.state,
    rebuilt: rebuild.status === 'rebuilt',
    artifactNewerThanSources: after.artifactNewerThanSources,
    detail: `${beforeDescription} → ${after.state}`,
  }
}

export interface SyncMarkerDecision {
  write: boolean
  reason: string
}

/**
 * FIX-LAB-02 的**唯一**写标记判定（纯函数）。
 *
 * 漏洞背景：原先 `buildStart`/`closeBundle` **无条件**写标记，且 `buildStart` 还传
 * `skipArtifactHash: true` 绕过产物哈希；于是"源码已变 + 产物是旧的 + 跳过重建/重建失败"时，
 * 标记被写成"新源码哈希 + 旧产物哈希"，下一次检查便把**旧产物**报成 `current` ⇒ 陈旧保护被绕过。
 *
 * 判定只承认两种"产物确实对应当前源码"的情形：
 *  1. 本次**重建成功**且重建后产物不旧于源码（`rebuilt === true`）；
 *  2. 运行开始时状态**已经**是 `current`（此时重写只是刷新时间戳，不会改变结论）。
 *
 * 其余一律不写：跳过重建、重建失败、`no-marker`/`artifact-older`/`sources-changed` 都要
 * **保留**既有标记（或维持无标记），让状态继续落在不可信区间。
 */
export function decideSyncMarkerWrite(result: WasmFreshnessGuardResult): SyncMarkerDecision {
  if (!result.ok) return { write: false, reason: 'guard did not pass (artifact missing) — nothing to record' }
  if (result.initial === 'current') return { write: true, reason: 'artifact was already current before this run; rewriting refreshes the timestamp only' }
  if (result.rebuilt && result.artifactNewerThanSources) {
    return { write: true, reason: 'a real rebuild produced the artifact from the current Rust sources' }
  }
  return {
    write: false,
    reason: `no proof that the artifact matches the current sources (start=${result.initial}, rebuilt=${result.rebuilt}, state=${result.state}) — keeping the existing marker`,
  }
}

/** 按 `decideSyncMarkerWrite` 的判定落盘（不写时完全不动既有标记）。 */
export function finalizeWasmGuardRun(root: string, result: WasmFreshnessGuardResult): SyncMarkerDecision {
  const decision = decideSyncMarkerWrite(result)
  if (decision.write) writeWasmSyncMarker(root)
  return decision
}

/** 读原始标记文本（用于在 `vite build` 清空 `dist` 之后**原样恢复**既有标记）。 */
export function readWasmSyncMarkerText(root: string): string | undefined {
  try {
    return readFileSync(resolve(root, WASM_SYNC_MARKER_RELATIVE_PATH), 'utf8')
  } catch {
    return undefined
  }
}

/**
 * `vite build` 会清空 `outDir`，而标记就放在 `playground/dist/` 里 —— 因此"本轮不写标记"时，
 * 既有的标记会被清掉，状态从 `sources-changed` 退化成 `no-marker`（信息更少，虽然同样安全）。
 * 这里在构建结束、判定为"不写"时把**构建前抓取的原始文本**放回去：这不是新断言，只是保留
 * "上一次我们确实知道产物对应哪份源码"这一事实，让陈旧诊断继续精确。
 */
export function restoreWasmSyncMarker(root: string, text: string): void {
  const markerPath = resolve(root, WASM_SYNC_MARKER_RELATIVE_PATH)
  mkdirSync(dirname(markerPath), { recursive: true })
  writeFileSync(markerPath, text)
}

/**
 * Vite 插件：`vite dev`（serve）/ `vite build` 前置重建 WASM；`vite preview` 不重建。
 *
 * 为什么重建放在 `buildStart`、标记放在 `closeBundle`：
 *  - `buildStart` 在 Vite 把 `publicDir`（即 `generated/`）拷进 `dist` **之前**执行，
 *    因此这一步重建出来的 WASM 一定会进本轮 dist；
 *  - 标记写在 `playground/dist/`（gitignored）。若在 `buildStart` 就写，它会被 Vite 清空 `outDir`
 *    抹掉，而"是否需要重建"的判定必须看到**上一轮**留下的标记 ⇒ `vite build` 在 `closeBundle` 才写。
 *    `serve`（dev）没有 `closeBundle`，故在 `buildStart` 当场写。
 *  - preview 的识别用 `configurePreviewServer`（Vite 只在 preview 里调它）：`ResolvedConfig`
 *    的公开类型上**没有** `isPreview` 字段，不能靠它。
 *
 * ⚠️ 写标记**必须**走 `decideSyncMarkerWrite`（FIX-LAB-02）：跳过重建或重建失败时写标记，
 * 等于把旧产物洗白成 `current`，会绕过整个陈旧保护。
 */
export function wasmFreshnessGuardPlugin(): Plugin {
  let editorRoot = process.cwd()
  let isPreview = false
  let isServe = false
  let lastResult: WasmFreshnessGuardResult | undefined
  let markerBeforeRun: string | undefined
  return {
    name: 'canvasforge:wasm-freshness-guard',
    enforce: 'pre',
    configResolved(config) {
      isServe = config.command === 'serve'
      const viteRoot = resolve(config.root)
      editorRoot = viteRoot.endsWith('playground') ? resolve(viteRoot, '..') : viteRoot
    },
    configurePreviewServer() {
      isPreview = true
    },
    buildStart() {
      if (isPreview) return
      // 先抓一份构建前的标记文本：`vite build` 会清空 `dist`（标记就住在里面），
      // 若本轮判定"不写"，就把它原样放回去，别让诊断信息白白降级。
      markerBeforeRun = readWasmSyncMarkerText(editorRoot)
      const result = runWasmFreshnessGuard({
        root: editorRoot,
        rebuild: true,
        skipRebuild: process.env[SKIP_REBUILD_ENV] === '1',
        log: (message) => console.log(message),
        warn: (message) => console.warn(message),
      })
      lastResult = result
      if (!result.ok) {
        throw new Error(
          `Rust/WASM artifact is required to run the Playground but is missing: ${result.detail}. `
          + `Build it with: node ${WASM_BUILD_SCRIPT_RELATIVE_PATH}`,
        )
      }
      // dev（serve）没有 closeBundle，且不会清空 dist：当场按**同一判定**决定是否落标记。
      // 判定见 `decideSyncMarkerWrite`：只有"真重建成功"或"本来就已经 current"才允许写。
      if (isServe) logMarkerDecision(finalizeWasmGuardRun(editorRoot, result))
    },
    closeBundle() {
      // `vite build`：产物已经拷进 dist，现在按 buildStart 那次运行的**同一结果**决定是否落标记。
      // 绝不能"无条件写"：跳过重建/重建失败时写标记会把旧产物洗白成 current（FIX-LAB-02）。
      if (isPreview || isServe || lastResult === undefined) return
      const decision = decideSyncMarkerWrite(lastResult)
      if (decision.write) {
        writeWasmSyncMarker(editorRoot)
      } else if (markerBeforeRun !== undefined && readWasmSyncMarkerText(editorRoot) === undefined) {
        // 判定为"不写"：把构建前的标记原样恢复（Vite 已把它连同 dist 一起清掉）。
        restoreWasmSyncMarker(editorRoot, markerBeforeRun)
      }
      logMarkerDecision(decision)
    },
  }
}

function logMarkerDecision(decision: SyncMarkerDecision): void {
  console.log(decision.write
    ? `[wasm-guard] sync marker written: ${decision.reason}`
    : `[wasm-guard] sync marker NOT written: ${decision.reason}`)
}

/** 供人工验收/测试直接打印的诊断文本。 */
export function describeWasmDiagnostics(root: string): string {
  const inspection = inspectWasmArtifact(root)
  return [
    `artifact: ${WASM_ARTIFACT_RELATIVE_PATH}`,
    `exists: ${inspection.state !== 'missing'} (bytes: ${inspection.artifactBytes})`,
    `state: ${describeWasmArtifactState(inspection.state)}`,
    `artifact newer than sources: ${inspection.artifactNewerThanSources}`,
    `marker syncedAt: ${inspection.marker?.syncedAt ?? 'none'}`,
    `marker sourcesSha256: ${inspection.marker?.sourcesSha256 ?? 'none'}`,
    `current sourcesSha256: ${inspection.currentSourcesSha256}`,
  ].join('\n')
}
