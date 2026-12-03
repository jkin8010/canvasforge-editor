import {
  ProjectIoBridgeError,
  createProjectIoBridge,
  createWasmProjectIoHost,
  type CanvasforgeProjectIoBridge,
  type CanvasforgeWasmProjectIoModule,
} from '../experiments/rust-wasm-image-processor/src/project-io.js'
import type { CanvasforgePackRequest, CanvasforgeUnpackResult } from '../src/core/project-io/types.js'

/** 宿主只需要一个入口：错误类型从这里再导出，调用方不必知道实验目录的路径。 */
export { ProjectIoBridgeError }

/**
 * E4-CANVASFORGE-02：Playground 的 `.mopng` project-io 宿主。
 *
 * 只在 `?runtime=wasm` 下按需加载生成物的自由函数（pack_project/unpack_project）；
 * 不上传/解析 ZIP（权威实现始终是 Rust）。加载失败或 ABI 缺失统一映射为
 * `CODEC_UNAVAILABLE`，调用方据此展示本地化提示。
 */
interface GeneratedProjectIoModule extends CanvasforgeWasmProjectIoModule {
  default?: (input?: string | URL | Request) => Promise<unknown>
}

let bridgePromise: Promise<CanvasforgeProjectIoBridge> | null = null

async function loadModule(): Promise<GeneratedProjectIoModule> {
  // 相对 document.baseURI：站点把 playground 部署在子路径下时根绝对路径会 404。
  const moduleUrl = new URL('rust_wasm_processor.js', document.baseURI).href
  const module = await import(/* @vite-ignore */ moduleUrl) as unknown as GeneratedProjectIoModule
  if (module.default) {
    await module.default(new URL('rust_wasm_processor_bg.wasm', document.baseURI))
  }
  return module
}

export function loadPlaygroundProjectIo(): Promise<CanvasforgeProjectIoBridge> {
  if (!bridgePromise) {
    bridgePromise = loadModule().then((module) => createProjectIoBridge(createWasmProjectIoHost(module))).catch((error: unknown) => {
      bridgePromise = null
      throw new ProjectIoBridgeError('CODEC_UNAVAILABLE', error instanceof Error ? error.message : String(error))
    })
  }
  return bridgePromise
}

export interface ProjectIoTestApi {
  unpack(bytesBase64: string): Promise<CanvasforgeUnpackResult>
  pack(request: CanvasforgePackRequest): Promise<string>
}

export function installProjectIoTestApi(): void {
  if (new URLSearchParams(window.location.search).get('project-test') !== '1') return
  const api: ProjectIoTestApi = {
    async unpack(bytesBase64: string) {
      const binary = atob(bytesBase64)
      const bytes = new Uint8Array(binary.length)
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
      const bridge = await loadPlaygroundProjectIo()
      return bridge.unpack(bytes)
    },
    async pack(request: CanvasforgePackRequest) {
      const bridge = await loadPlaygroundProjectIo()
      const bytes = await bridge.pack(request)
      let binary = ''
      const chunk = 0x8000
      for (let offset = 0; offset < bytes.length; offset += chunk) binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
      return btoa(binary)
    },
  }
  ;(window as unknown as { __canvasforgeProjectTest?: ProjectIoTestApi }).__canvasforgeProjectTest = api
}
