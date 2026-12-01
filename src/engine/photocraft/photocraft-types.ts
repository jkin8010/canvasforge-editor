import type { DocumentPatch, ExportOptions, ViewportState } from '../types.js'

export type PhotoCraftJsonValue =
  | null
  | string
  | number
  | boolean
  | PhotoCraftJsonValue[]
  | { [key: string]: PhotoCraftJsonValue }

export interface PhotoCraftDocumentProjection {
  readonly schemaVersion: 1
  readonly id: string
  readonly metadata: { [key: string]: PhotoCraftJsonValue }
  readonly canvas: { [key: string]: PhotoCraftJsonValue }
  readonly rootLayerIds: readonly string[]
  readonly layers: { [key: string]: { [key: string]: PhotoCraftJsonValue } }
  readonly assets: { [key: string]: { [key: string]: PhotoCraftJsonValue } }
  readonly guides: readonly { [key: string]: PhotoCraftJsonValue }[]
  readonly extensionData?: { [key: string]: PhotoCraftJsonValue }
}

/**
 * The only boundary between canvasforge/editor and a PhotoCraft implementation.
 *
 * An implementation may internally hold Rust/WASM, egui, GPU, or browser
 * objects, but none of those objects are allowed to cross this interface.
 */
export interface PhotoCraftRuntime {
  readonly version: string
  mount?(container: HTMLElement): Promise<void>
  unmount?(): Promise<void>
  initialize(): Promise<void>
  setDocument(document: PhotoCraftDocumentProjection): Promise<void>
  applyPatches?(patches: readonly DocumentPatch[], document?: PhotoCraftDocumentProjection): Promise<void>
  setViewport?(viewport: ViewportState): void | Promise<void>
  export(options: ExportOptions): Promise<PhotoCraftExportPayload>
  dispose(): Promise<void>
}

export type PhotoCraftExportPayload = Blob | ArrayBuffer | Uint8Array

export interface PhotoCraftEngineOptions {
  createRuntime: () => PhotoCraftRuntime | Promise<PhotoCraftRuntime>
}

export const PHOTOCRAFT_CAPABILITIES = Object.freeze({
  documentProjection: 'photocraft.document-projection',
  export: 'photocraft.export',
} as const)
