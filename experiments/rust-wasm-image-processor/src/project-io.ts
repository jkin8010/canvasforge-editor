import type {
  CanvasforgeIssue,
  CanvasforgePackRequest,
  CanvasforgeRecovery,
  CanvasforgeUnpackResponse,
  CanvasforgeUnpackResult,
} from '../../../src/core/project-io/types.js'

/**
 * E4-CANVASFORGE-01：`.canvasforge` project-io 的宿主桥。
 *
 * Rust/WASM 是权威实现；本文件只负责：
 * - 把 pack 请求序列化成 JSON、把返回字节转成 Uint8Array；
 * - 把 unpack 的结构化 JSON 原样解析（成功/失败都不 throw，便于 UI 展示诊断）；
 * - 把 host 抛出的结构化错误 JSON 归一到 `ProjectIoBridgeError`。
 *
 * `host` 可注入：WASM 自由函数（`createWasmProjectIoHost`）或 Node 测试 fake。
 */
export interface CanvasforgeProjectIoHost {
  packProject(requestJson: string): Uint8Array | Promise<Uint8Array>
  unpackProject(bytes: Uint8Array): string | Promise<string>
  /** CANVASFORGE-STREAM-01：可选会话式打包 ABI。 */
  packBegin?(requestJson: string): string | Promise<string>
  packAddAsset?(sessionId: number, path: string, bytes: Uint8Array): string | Promise<string>
  packAddEntry?(sessionId: number, path: string, kind: string, bytes: Uint8Array): string | Promise<string>
  packFinish?(sessionId: number): Uint8Array | Promise<Uint8Array>
  packCancel?(sessionId: number): string | Promise<string>
  /** CANVASFORGE-OPFS-01：可选分块输出 ABI。 */
  packDrain?(sessionId: number): Uint8Array | Promise<Uint8Array>
  packFinishDrained?(sessionId: number): Uint8Array | Promise<Uint8Array>
}

export interface CanvasforgePackSessionInfo {
  readonly sessionId: number
}

export interface CanvasforgeStreamingProjectIoBridge {
  beginPack(request: unknown): Promise<CanvasforgePackSessionInfo>
  addPackAsset(sessionId: number, path: string, bytes: Uint8Array): Promise<void>
  addPackEntry(sessionId: number, path: string, kind: string, bytes: Uint8Array): Promise<void>
  finishPack(sessionId: number): Promise<Uint8Array>
  cancelPack(sessionId: number): Promise<void>
  /** CANVASFORGE-OPFS-01：drain 自上次 drain 后稳定的 ZIP 字节；finish 后返回剩余尾部。 */
  drainPack?(sessionId: number): Promise<Uint8Array>
  finishPackDrained?(sessionId: number): Promise<Uint8Array>
}

export interface CanvasforgeWasmProjectIoModule {
  pack_project?: (request: string) => Uint8Array
  unpack_project?: (bytes: Uint8Array) => string
  pack_begin?: (request: string) => string
  pack_add_asset?: (sessionId: number, path: string, bytes: Uint8Array) => string
  pack_add_entry?: (sessionId: number, path: string, kind: string, bytes: Uint8Array) => string
  pack_finish?: (sessionId: number) => Uint8Array
  pack_cancel?: (sessionId: number) => string
  pack_drain?: (sessionId: number) => Uint8Array
  pack_finish_drained?: (sessionId: number) => Uint8Array
}

export interface CanvasforgeProjectIoBridge extends CanvasforgeStreamingProjectIoBridge {
  pack(request: CanvasforgePackRequest): Promise<Uint8Array>
  unpack(bytes: Uint8Array): Promise<CanvasforgeUnpackResult>
}

export class ProjectIoBridgeError extends Error {
  readonly code: string
  readonly issue?: CanvasforgeIssue
  readonly recovery?: CanvasforgeRecovery

  constructor(code: string, message: string, issue?: CanvasforgeIssue, recovery?: CanvasforgeRecovery) {
    super(message)
    this.name = 'ProjectIoBridgeError'
    this.code = code
    this.issue = issue
    this.recovery = recovery
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseStructuredError(error: unknown): { issue?: CanvasforgeIssue; recovery?: CanvasforgeRecovery } {
  const candidates: unknown[] = []
  if (typeof error === 'string') candidates.push(error)
  if (error instanceof Error) candidates.push(error.message)
  if (isRecord(error)) candidates.push(error)
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      try {
        const parsed: unknown = JSON.parse(candidate)
        if (isRecord(parsed) && isRecord(parsed.error)) {
          return {
            issue: parsed.error as unknown as CanvasforgeIssue,
            recovery: parsed.recovery as unknown as CanvasforgeRecovery | undefined,
          }
        }
      } catch {
        // 不是 JSON，继续尝试下一种来源。
      }
    } else if (isRecord(candidate) && isRecord(candidate.error)) {
      return {
        issue: candidate.error as unknown as CanvasforgeIssue,
        recovery: candidate.recovery as unknown as CanvasforgeRecovery | undefined,
      }
    }
  }
  return {}
}

function asBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (Array.isArray(value)) return Uint8Array.from(value as number[])
  throw new ProjectIoBridgeError('INVALID_RESPONSE', 'project-io host returned a non-byte pack result')
}

function streamingHost(host: CanvasforgeProjectIoHost): Required<Pick<CanvasforgeProjectIoHost, 'packBegin' | 'packAddAsset' | 'packAddEntry' | 'packFinish' | 'packCancel'>> {
  if (!host.packBegin || !host.packAddAsset || !host.packAddEntry || !host.packFinish || !host.packCancel) {
    throw new ProjectIoBridgeError('CODEC_UNAVAILABLE', 'Rust/WASM streaming project pack ABI is unavailable; rebuild the WASM artifact.')
  }
  return host as Required<Pick<CanvasforgeProjectIoHost, 'packBegin' | 'packAddAsset' | 'packAddEntry' | 'packFinish' | 'packCancel'>>
}

function sessionIdFrom(json: string): number {
  let parsed: unknown
  try { parsed = JSON.parse(json) } catch { throw new ProjectIoBridgeError('INVALID_RESPONSE', 'packBegin returned invalid JSON') }
  if (!isRecord(parsed) || parsed.ok !== true || typeof parsed.sessionId !== 'number') {
    const { issue, recovery } = parseStructuredError(json)
    throw new ProjectIoBridgeError(issue?.code ?? 'PACK_FAILED', issue?.message ?? 'packBegin failed', issue, recovery)
  }
  return parsed.sessionId
}

function checkSessionOp(json: string): void {
  let parsed: unknown
  try { parsed = JSON.parse(json) } catch { throw new ProjectIoBridgeError('INVALID_RESPONSE', 'streaming pack operation returned invalid JSON') }
  if (isRecord(parsed) && parsed.ok === true) return
  const { issue, recovery } = parseStructuredError(json)
  throw new ProjectIoBridgeError(issue?.code ?? 'PACK_FAILED', issue?.message ?? 'streaming pack operation failed', issue, recovery)
}

export function createProjectIoBridge(host: CanvasforgeProjectIoHost): CanvasforgeProjectIoBridge {
  return {
    async beginPack(request) {
      const streaming = streamingHost(host)
      return { sessionId: sessionIdFrom(String(await streaming.packBegin(JSON.stringify(request)))) }
    },
    async addPackAsset(sessionId, path, bytes) {
      const streaming = streamingHost(host)
      checkSessionOp(String(await streaming.packAddAsset(sessionId, path, bytes)))
    },
    async addPackEntry(sessionId, path, kind, bytes) {
      const streaming = streamingHost(host)
      checkSessionOp(String(await streaming.packAddEntry(sessionId, path, kind, bytes)))
    },
    async finishPack(sessionId) {
      const streaming = streamingHost(host)
      try { return asBytes(await streaming.packFinish(sessionId)) } catch (error) {
        if (error instanceof ProjectIoBridgeError) throw error
        const { issue, recovery } = parseStructuredError(error)
        throw new ProjectIoBridgeError(issue?.code ?? 'PACK_FAILED', issue?.message ?? 'streaming pack finish failed', issue, recovery)
      }
    },
    async cancelPack(sessionId) {
      const streaming = streamingHost(host)
      checkSessionOp(String(await streaming.packCancel(sessionId)))
    },
    async drainPack(sessionId) {
      if (!host.packDrain) throw new ProjectIoBridgeError('CODEC_UNAVAILABLE', 'Rust/WASM pack drain ABI is unavailable; rebuild the WASM artifact.')
      try { return asBytes(await host.packDrain(sessionId)) } catch (error) {
        if (error instanceof ProjectIoBridgeError) throw error
        const { issue, recovery } = parseStructuredError(error)
        throw new ProjectIoBridgeError(issue?.code ?? 'PACK_FAILED', issue?.message ?? 'streaming pack drain failed', issue, recovery)
      }
    },
    async finishPackDrained(sessionId) {
      if (!host.packFinishDrained) throw new ProjectIoBridgeError('CODEC_UNAVAILABLE', 'Rust/WASM finish-drained ABI is unavailable; rebuild the WASM artifact.')
      try { return asBytes(await host.packFinishDrained(sessionId)) } catch (error) {
        if (error instanceof ProjectIoBridgeError) throw error
        const { issue, recovery } = parseStructuredError(error)
        throw new ProjectIoBridgeError(issue?.code ?? 'PACK_FAILED', issue?.message ?? 'streaming pack finish drained failed', issue, recovery)
      }
    },
    async pack(request) {
      let json: string
      try {
        json = JSON.stringify(request)
      } catch (error) {
        throw new ProjectIoBridgeError('INVALID_REQUEST', `pack request is not JSON-serializable: ${String(error)}`)
      }
      try {
        return asBytes(await host.packProject(json))
      } catch (error) {
        if (error instanceof ProjectIoBridgeError) throw error
        const { issue, recovery } = parseStructuredError(error)
        throw new ProjectIoBridgeError(issue?.code ?? 'PACK_FAILED', issue?.message ?? 'project-io pack failed', issue, recovery)
      }
    },

    async unpack(bytes) {
      let text: string
      try {
        text = await host.unpackProject(bytes)
      } catch (error) {
        const { issue, recovery } = parseStructuredError(error)
        throw new ProjectIoBridgeError(issue?.code ?? 'UNPACK_FAILED', issue?.message ?? 'project-io unpack failed', issue, recovery)
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        throw new ProjectIoBridgeError('INVALID_RESPONSE', 'project-io host returned invalid JSON')
      }
      if (!isRecord(parsed) || typeof parsed.ok !== 'boolean') {
        throw new ProjectIoBridgeError('INVALID_RESPONSE', 'project-io response must contain a boolean `ok`')
      }
      return parsed as CanvasforgeUnpackResponse
    },
  }
}

/** 把生成物 facade（自由函数）适配成 host；缺失 ABI 时明确报错，不静默降级。 */
export function createWasmProjectIoHost(module: CanvasforgeWasmProjectIoModule): CanvasforgeProjectIoHost {
  if (typeof module.pack_project !== 'function' || typeof module.unpack_project !== 'function') {
    throw new ProjectIoBridgeError('CODEC_UNAVAILABLE', 'Rust/WASM project-io ABI is unavailable; rebuild the WASM artifact.')
  }
  return {
    packProject: (requestJson) => module.pack_project!(requestJson),
    unpackProject: (bytes) => module.unpack_project!(bytes),
    ...(typeof module.pack_begin === 'function' && typeof module.pack_add_asset === 'function' && typeof module.pack_add_entry === 'function' && typeof module.pack_finish === 'function' && typeof module.pack_cancel === 'function'
      ? {
          packBegin: (requestJson: string) => module.pack_begin!(requestJson),
          packAddAsset: (sessionId: number, path: string, bytes: Uint8Array) => module.pack_add_asset!(sessionId, path, bytes),
          packAddEntry: (sessionId: number, path: string, kind: string, bytes: Uint8Array) => module.pack_add_entry!(sessionId, path, kind, bytes),
          packFinish: (sessionId: number) => module.pack_finish!(sessionId),
          packCancel: (sessionId: number) => module.pack_cancel!(sessionId),
          ...(typeof module.pack_drain === 'function' ? { packDrain: (sessionId: number) => module.pack_drain!(sessionId) } : {}),
          ...(typeof module.pack_finish_drained === 'function' ? { packFinishDrained: (sessionId: number) => module.pack_finish_drained!(sessionId) } : {}),
        }
      : {}),
  }
}
