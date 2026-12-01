import type {
  AssetResult,
  ExportInput,
  RustWasmProcessorBackend,
  ProcessorCapability,
  ProcessorOperation,
} from './types.js'
import { rasterBytes } from './raster-input.js'

/**
 * The small host-facing portion of the WASM facade used by the processor.
 *
 * The current facade exposes export already. `process` is deliberately
 * optional: until the Rust ABI provides a pixel-operation endpoint, those
 * capabilities must not be advertised to Editor Runtime.
 */
export interface RustWasmProcessorHost {
  readonly version: string
  export?(options: unknown, source: Uint8Array): Promise<Uint8Array>
  process?(operation: ProcessorOperation, source: Uint8Array, mask?: Uint8Array, originalSource?: Uint8Array): Promise<RustWasmAsset>
}

export interface RustWasmAsset {
  readonly assetId?: string
  readonly bytes: Uint8Array
  readonly width: number
  readonly height: number
  readonly mimeType: string
  readonly metadata?: Readonly<Record<string, unknown>>
}

export interface RustWasmProcessorBackendOptions {
  readonly processCapabilities?: readonly Exclude<ProcessorCapability, 'export'>[]
}

/**
 * Converts the browser-side WASM facade into the generic processor backend.
 * Blob conversion happens at this boundary; no Rust/WASM object is exposed to
 * Editor Core or persisted in the document.
 */
export function createRustWasmProcessorBackend(
  host: RustWasmProcessorHost,
  options: RustWasmProcessorBackendOptions = {},
): RustWasmProcessorBackend {
  const processCapabilities = new Set(options.processCapabilities ?? [])
  const capabilities = new Set<ProcessorCapability>()
  if (host.export) capabilities.add('export')
  if (host.process) {
    for (const capability of processCapabilities) capabilities.add(capability)
  }

  return {
    version: host.version,
    capabilities,
    async process(operation) {
      if (!host.process) throw new Error('Rust/WASM Image Processor process ABI is unavailable')
      // Every byte payload is normalized to PNG here: Rust has no SVG decoder, while the
      // document model deliberately allows `image/svg+xml` assets (newly created raster masks,
      // test selections, legacy imports). PNG payloads short-circuit on the signature check.
      // `mask-combine` / `selection-combine` 的主载荷叫 `base`（领域命名）；其余 kind 一律是 `source`。
      const sourceInput = operation.kind === 'apng-encode' || operation.kind === 'apng-encode-begin' || operation.kind === 'apng-encode-add-frame' || operation.kind === 'apng-encode-finish' || operation.kind === 'apng-encode-cancel'
        ? undefined
        : operation.kind === 'mask-combine' || operation.kind === 'selection-combine'
          ? operation.input.base
          : operation.input.source
      // 元信息检查必须保留原始容器（JPEG APP1/Exif、PNG eXIf）；不得先光栅化成 PNG。
      const metadataOperation = operation.kind === 'png-metadata' || operation.kind === 'image-metadata' || operation.kind === 'png-metadata-write' || operation.kind === 'apng-info' || operation.kind === 'apng-frames' || operation.kind === 'apng-trim' || operation.kind === 'apng-export'
      const source = operation.kind === 'apng-encode' || operation.kind === 'apng-encode-begin' || operation.kind === 'apng-encode-add-frame' || operation.kind === 'apng-encode-finish' || operation.kind === 'apng-encode-cancel'
        ? new Uint8Array()
        : metadataOperation
          ? new Uint8Array(await sourceInput!.blob.arrayBuffer())
          : await rasterBytes(sourceInput!)
      const mask = (operation.kind === 'mask-combine' || operation.kind === 'selection-combine') && operation.input.other
        ? await rasterBytes(operation.input.other)
        : (operation.kind === 'mask' || operation.kind === 'decontaminate-color' || operation.kind === 'guided-matting') && 'mask' in operation.input && operation.input.mask
          ? await rasterBytes(operation.input.mask)
          : undefined
      const originalSource = operation.kind === 'brush' && operation.input.originalSource
        ? await rasterBytes(operation.input.originalSource)
        : undefined
      const result = await host.process(operation, source, mask, originalSource)
      return {
        assetId: result.assetId ?? sourceInput?.assetId ?? crypto.randomUUID(),
        blob: new Blob([copyBytes(result.bytes)], { type: result.mimeType }),
        width: result.width,
        height: result.height,
        mimeType: result.mimeType,
        sourceOperation: operation.kind,
        metadata: result.metadata,
      } satisfies AssetResult
    },
    async export(input: ExportInput) {
      if (!host.export) throw new Error('Rust/WASM source-bound export ABI is unavailable')
      if (input.format !== 'image/png') {
        throw new Error(`Rust/WASM PNG codec does not support ${input.format}`)
      }
      const source = await rasterBytes(input.source)
      const bytes = await host.export({ format: input.format, quality: input.quality }, source)
      return new Blob([copyBytes(bytes)], { type: input.format })
    },
  }
}

function copyBytes(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}
