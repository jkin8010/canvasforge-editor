import { RustWasmBridge } from '../experiments/rust-wasm-image-processor/src/rust-wasm-bridge.js'
import {
  createRustWasmLoader,
  type RustWasmModule,
} from '../experiments/rust-wasm-image-processor/src/rust-wasm-loader.js'
import type {
  PhotoCraftDocumentProjection,
  PhotoCraftJsonValue,
  PhotoCraftRuntime,
} from '../src/engine/photocraft/index.js'
import type { ExportOptions } from '../src/engine/index.js'
import { AssetResolver, type DocumentAsset } from '../src/core/index.js'
import type { DocumentPatch } from '../src/engine/types.js'

export function createPhotoCraftWasmRuntime(): PhotoCraftRuntime {
  const bridge = new RustWasmBridge(createRustWasmLoader(async () => {
    const moduleUrl = new URL(
      '../experiments/rust-wasm-image-processor/generated/rust_wasm_processor.js',
      import.meta.url,
    ).href
    return await import(/* @vite-ignore */ moduleUrl) as unknown as RustWasmModule
  }))
  return new BrowserPhotoCraftRuntime(bridge)
}

class BrowserPhotoCraftRuntime implements PhotoCraftRuntime {
  private projection: PhotoCraftDocumentProjection | undefined
  private initialized = false
  private canvas: HTMLCanvasElement | undefined
  private viewport = { zoom: 1, pan: { x: 0, y: 0 } }
  private readonly assetResolver = new AssetResolver()
  private readonly nativeLayerIds = new Map<string, number>()
  private readonly rasterizedNativeShapeIds = new Set<number>()
  private patchQueue = Promise.resolve()
  private previewTimer: ReturnType<typeof setTimeout> | undefined
  private previewPromise: Promise<void> | undefined

  private runtimeVersion = 'rust-wasm'

  // 收的是 bridge 而不是 facade：facade 要到 init 之后才存在，版本号也只能那时才拿得到。
  constructor(private readonly bridge: RustWasmBridge) {}

  get version(): string {
    return this.runtimeVersion
  }

  async initialize(): Promise<void> {
    const initialized = await this.bridge.init()
    this.runtimeVersion = initialized.version
    this.initialized = true
  }

  async mount(container: HTMLElement): Promise<void> {
    const canvas = document.createElement('canvas')
    canvas.className = 'canvasforge-photocraft-runtime-canvas'
    canvas.setAttribute('aria-label', 'PhotoCraft canvas')
    canvas.style.position = 'absolute'
    canvas.style.left = '0'
    canvas.style.top = '0'
    canvas.style.transformOrigin = '0 0'
    container.appendChild(canvas)
    this.canvas = canvas
    this.applyViewport()
  }

  async setDocument(document: PhotoCraftDocumentProjection): Promise<void> {
    this.assertInitialized()
    await this.flushPreview()
    if (this.projection && equivalentProjection(this.projection, document)) {
      this.projection = document
      return
    }
    this.projection = document
    this.nativeLayerIds.clear()
    this.rasterizedNativeShapeIds.clear()
    const canvas = document.canvas
    await this.bridge.openDocument(JSON.stringify({
      name: document.metadata.name,
      width: canvas.width,
      height: canvas.height,
      background: toRgba(canvas.background),
    }))
    await this.projectLayers(document, document.rootLayerIds)
    await this.renderPreview()
  }

  async applyPatches(patches: readonly DocumentPatch[], nextDocument?: PhotoCraftDocumentProjection): Promise<void> {
    const operation = this.patchQueue.then(async () => {
      if (!nextDocument) return
      // PhotoCraft's public layer.setProps does not support geometric
      // transforms. Simple move/scale/rotate gestures can use the native
      // affine command; every other patch falls back to a complete projection.
      if (this.projection && await this.applyNativeTransforms(patches, nextDocument)) return
      await this.setDocument(nextDocument)
    })
    this.patchQueue = operation.catch(() => undefined)
    await operation
  }

  async export(options: ExportOptions): Promise<Uint8Array> {
    this.assertInitialized()
    if (!this.projection) throw new Error('PhotoCraft runtime has no document')
    const extension = options.format.split('/')[1] ?? 'png'
    return await this.bridge.export({ name: `canvasforge-export.${extension}` })
  }

  async dispose(): Promise<void> {
    await this.flushPreview()
    this.projection = undefined
    this.initialized = false
    await this.bridge.dispose()
  }

  async unmount(): Promise<void> {
    this.canvas?.remove()
    this.canvas = undefined
  }

  setViewport(viewport: { zoom: number; pan: { x: number; y: number } }): void {
    this.viewport = { zoom: viewport.zoom, pan: { ...viewport.pan } }
    this.applyViewport()
  }

  private async renderPreview(): Promise<void> {
    const canvas = this.canvas
    const projection = this.projection
    if (!canvas || !projection) return
    // canvas 是 JSON 记录：宽高必须按 numberValue 取，不能当数字直接用。
    const width = Math.round(numberValue(projection.canvas.width))
    const height = Math.round(numberValue(projection.canvas.height))
    if (width <= 0 || height <= 0) {
      throw new Error(`PhotoCraft document has an invalid canvas size: ${width}×${height}`)
    }
    const rgba = await this.bridge.render({ x: 0, y: 0, width, height })
    if (rgba.length !== width * height * 4) {
      throw new Error(`PhotoCraft returned ${rgba.length} RGBA bytes for ${width}×${height}`)
    }
    canvas.width = width
    canvas.height = height
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
    canvas.getContext('2d')?.putImageData(
      new ImageData(new Uint8ClampedArray(rgba), width, height),
      0,
      0,
    )
    this.applyViewport()
  }

  private async projectLayers(
    document: PhotoCraftDocumentProjection,
    layerIds: readonly string[],
    inheritedOpacity = 1,
    inheritedVisible = true,
  ): Promise<void> {
    // 登记表按 `document.layers` 的记录键存：applyNativeTransforms 用 patch.path[1]（记录键）查表，
    // JSON 里的 id 字段可能与记录键不一致，用它当 key 会让变换落到别的图层上。
    for (const layerId of layerIds) {
      const layer = document.layers[layerId]
      if (!layer) continue
      const visible = inheritedVisible && layer.visible !== false
      const opacity = inheritedOpacity * numberValue(layer.opacity, 1)
      const transform = isRecord(layer.transform) ? layer.transform : {}
      const size = isRecord(layer.size) ? layer.size : {}
      const x = numberValue(transform.x)
      const y = numberValue(transform.y)
      const width = Math.max(1, numberValue(size.width, 1) * numberValue(transform.scaleX, 1))
      const height = Math.max(1, numberValue(size.height, 1) * numberValue(transform.scaleY, 1))
      const name = typeof layer.name === 'string' ? layer.name : layerId

      if (layer.type === 'group') {
        const children = Array.isArray(layer.childIds)
          ? layer.childIds.filter((childId): childId is string => typeof childId === 'string')
          : []
        await this.projectLayers(document, children, opacity, visible)
        continue
      }

      if (!visible) continue

      if (layer.type === 'image') {
        const assetId = typeof layer.assetId === 'string' ? layer.assetId : undefined
        if (assetId === undefined) throw new Error(`Image layer ${layerId} has no asset id`)
        const asset = document.assets[assetId]
        if (!isRecord(asset)) throw new Error(`Missing image asset: ${assetId}`)
        const resolved = await this.assetResolver.resolve(asset as unknown as DocumentAsset)
        const bytes = new Uint8Array(await resolved.blob.arrayBuffer())
        const assetWidth = numberValue(asset.width)
        const assetHeight = numberValue(asset.height)
        const result = await this.bridge.placeImage(name, bytes, {
          center: [x + width / 2, y + height / 2],
          ...(assetWidth > 0 && assetHeight > 0
            ? { scale: Math.min(width / assetWidth, height / assetHeight) * 100 }
            : {}),
        })
        this.rememberNativeLayer(layerId, result)
        await this.applyLayerState(result, layer, opacity)
        await this.applyLayerTransform(result, layer)
        continue
      }

      if (layer.type === 'shape' && (layer.shape === 'rectangle' || layer.shape === 'ellipse')) {
        const result = await this.bridge.execute('shape.create', {
          kind: layer.shape === 'ellipse' ? 'ellipse' : 'rect',
          rect: [x, y, width, height],
          fill: toPhotoCraftColor(layer.fill),
          ...(layer.strokeWidth && layer.stroke
            ? { stroke: { width: layer.strokeWidth, color: toPhotoCraftColor(layer.stroke) } }
            : {}),
          ...(layer.radius ? { radius: layer.radius } : {}),
          name,
        })
        this.rememberNativeLayer(layerId, result)
        await this.applyLayerState(result, layer, opacity)
        await this.applyLayerTransform(result, layer)
        continue
      }

      if (layer.type === 'text') {
        const result = await this.bridge.execute('type.create', {
          x,
          y,
          text: layer.text,
          size: Math.max(1, numberValue(layer.fontSize, 12)),
          font: layer.fontFamily,
          align: layer.align,
          color: toPhotoCraftColor(layer.fill),
          name,
        })
        this.rememberNativeLayer(layerId, result)
        await this.applyLayerState(result, layer, opacity)
        await this.applyLayerTransform(result, layer)
      }
    }
  }

  private async applyNativeTransforms(
    patches: readonly DocumentPatch[],
    nextDocument: PhotoCraftDocumentProjection,
  ): Promise<boolean> {
    if (patches.length === 0 || !this.projection) return false
    const layerIds = new Set<string>()
    const changedProperties = new Map<string, Set<string>>()
    for (const patch of patches) {
      const property = patch.path[3]
      if (
        patch.op !== 'replace'
        || patch.path[0] !== 'layers'
        || typeof patch.path[1] !== 'string'
        || patch.path[2] !== 'transform'
        || (property !== 'x' && property !== 'y' && property !== 'scaleX' && property !== 'scaleY' && property !== 'rotation')
        || typeof patch.value !== 'number'
      ) return false
      layerIds.add(patch.path[1])
      const properties = changedProperties.get(patch.path[1]) ?? new Set<string>()
      properties.add(property)
      changedProperties.set(patch.path[1], properties)
    }
    const deltas: Array<{
      nativeLayerId: number
      shape: boolean
      command: 'edit.transform' | 'shape.edit'
      matrix: [number, number, number, number, number, number]
    }> = []
    for (const layerId of layerIds) {
      const previous = this.projection.layers[layerId]
      const next = nextDocument.layers[layerId]
      const nativeLayerId = this.nativeLayerIds.get(layerId)
      if (!previous || !next || nativeLayerId === undefined) return false
      const previousTransform = isRecord(previous.transform) ? previous.transform : {}
      const nextTransform = isRecord(next.transform) ? next.transform : {}
      if (!isSimpleNativeTransform(previousTransform, nextTransform)) return false
      const properties = changedProperties.get(layerId) ?? new Set<string>()
      const rotationOnly = properties.has('rotation')
        && [...properties].every((property) => property === 'rotation')
      if (rotationOnly) {
        if (numberValue(previousTransform.rotation) !== 0) return false
        const delta = (numberValue(nextTransform.rotation) - numberValue(previousTransform.rotation)) * Math.PI / 180
        const cos = Math.cos(delta)
        const sin = Math.sin(delta)
        const { x: pivotX, y: pivotY } = layerTransformPivot(previous, previousTransform)
        deltas.push({
          nativeLayerId,
          shape: previous.type === 'shape',
          command: 'edit.transform',
          matrix: [
            cos,
            sin,
            -sin,
            cos,
            pivotX - cos * pivotX + sin * pivotY,
            pivotY - sin * pivotX - cos * pivotY,
          ],
        })
        continue
      }
      const previousPivot = isRecord(previousTransform.pivot) ? previousTransform.pivot : {}
      const nextPivot = isRecord(nextTransform.pivot) ? nextTransform.pivot : {}
      if (
        numberValue(previousPivot.x) !== 0
        || numberValue(previousPivot.y) !== 0
        || numberValue(nextPivot.x) !== 0
        || numberValue(nextPivot.y) !== 0
      ) return false
      if (properties.has('rotation') || numberValue(previousTransform.rotation) !== 0 || numberValue(nextTransform.rotation) !== 0) return false
      const oldScaleX = numberValue(previousTransform.scaleX, 1)
      const oldScaleY = numberValue(previousTransform.scaleY, 1)
      const nextScaleX = numberValue(nextTransform.scaleX, 1)
      const nextScaleY = numberValue(nextTransform.scaleY, 1)
      if (oldScaleX === 0 || oldScaleY === 0) return false
      const scaleX = nextScaleX / oldScaleX
      const scaleY = nextScaleY / oldScaleY
      deltas.push({
        nativeLayerId,
        shape: previous.type === 'shape',
        command: previous.type === 'shape' && this.rasterizedNativeShapeIds.has(nativeLayerId)
          ? 'edit.transform'
          : previous.type === 'shape' ? 'shape.edit' : 'edit.transform',
        matrix: [
          scaleX,
          0,
          0,
          scaleY,
          numberValue(nextTransform.x) - scaleX * numberValue(previousTransform.x),
          numberValue(nextTransform.y) - scaleY * numberValue(previousTransform.y),
        ],
      })
    }
    for (const delta of deltas) {
      if (isIdentityMatrix(delta.matrix)) continue
      if (delta.shape && delta.command === 'edit.transform') {
        await this.ensureRasterizedShape(delta.nativeLayerId)
      }
      await this.bridge.execute(delta.command, delta.command === 'shape.edit'
        ? { layer: delta.nativeLayerId, transform: delta.matrix }
        : { layer: delta.nativeLayerId, matrix: delta.matrix, interpolation: 'bilinear' })
    }
    this.projection = nextDocument
    void this.requestPreview().catch(() => undefined)
    return true
  }

  private rememberNativeLayer(layerId: string, result: unknown): void {
    const nativeLayerId = isRecord(result) ? result.layer : undefined
    if (typeof nativeLayerId === 'number') {
      this.nativeLayerIds.set(layerId, nativeLayerId)
    }
  }

  private async applyLayerState(
    result: unknown,
    layer: Record<string, unknown>,
    opacity: number,
  ): Promise<void> {
    const nativeLayerId = isRecord(result) ? result.layer : undefined
    if (typeof nativeLayerId !== 'number') return
    if (opacity !== 1) {
      await this.bridge.execute('layer.setProps', { layer: nativeLayerId, opacity })
    }
    const mask = isRecord(layer.mask) ? layer.mask : undefined
    if (!mask) return
    await this.bridge.execute(
      mask.enabled === false ? 'layer.layerMask.hideAll' : 'layer.layerMask.revealAll',
      { layer: nativeLayerId },
    )
  }

  private async applyLayerTransform(
    result: unknown,
    layer: Record<string, unknown>,
  ): Promise<void> {
    const nativeLayerId = isRecord(result) ? result.layer : undefined
    if (typeof nativeLayerId !== 'number') return
    const transform = isRecord(layer.transform) ? layer.transform : {}
    if (
      numberValue(transform.skewX) !== 0
      || numberValue(transform.skewY) !== 0
      || transform.flipX === true
      || transform.flipY === true
    ) return
    const rotation = numberValue(transform.rotation)
    if (rotation === 0) return
    const radians = rotation * Math.PI / 180
    const cos = Math.cos(radians)
    const sin = Math.sin(radians)
    const { x, y } = layerTransformPivot(layer, transform)
    const matrix: [number, number, number, number, number, number] = [
      cos,
      sin,
      -sin,
      cos,
      x - cos * x + sin * y,
      y - sin * x - cos * y,
    ]
    if (layer.type === 'shape') {
      await this.ensureRasterizedShape(nativeLayerId)
      await this.bridge.execute('edit.transform', { layer: nativeLayerId, matrix, interpolation: 'bilinear' })
      return
    }
    await this.bridge.execute('edit.transform', { layer: nativeLayerId, matrix, interpolation: 'bilinear' })
  }

  private async ensureRasterizedShape(nativeLayerId: number): Promise<void> {
    if (this.rasterizedNativeShapeIds.has(nativeLayerId)) return
    await this.bridge.execute('shape.rasterize', { layer: nativeLayerId })
    this.rasterizedNativeShapeIds.add(nativeLayerId)
  }

  private applyViewport(): void {
    if (!this.canvas) return
    const { zoom, pan } = this.viewport
    this.canvas.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`
  }

  private requestPreview(): Promise<void> {
    if (this.previewPromise) return this.previewPromise
    this.previewPromise = new Promise<void>((resolve, reject) => {
      this.previewTimer = setTimeout(() => {
        this.previewTimer = undefined
        void this.renderPreview().then(resolve, reject).finally(() => {
          this.previewPromise = undefined
        })
      }, 16)
    })
    return this.previewPromise
  }

  private async flushPreview(): Promise<void> {
    if (this.previewPromise) await this.previewPromise
  }

  private assertInitialized(): void {
    if (!this.initialized) throw new Error('PhotoCraft runtime has not been initialized')
  }
}

function isSimpleNativeTransform(
  previous: Record<string, unknown>,
  next: Record<string, unknown>,
): boolean {
  return numberValue(previous.skewX) === 0
    && numberValue(previous.skewY) === 0
    && numberValue(next.skewX) === 0
    && numberValue(next.skewY) === 0
    && previous.flipX !== true
    && previous.flipY !== true
    && next.flipX !== true
    && next.flipY !== true
}

function layerTransformPivot(
  layer: Record<string, unknown>,
  transform: Record<string, unknown>,
): { x: number; y: number } {
  const size = isRecord(layer.size) ? layer.size : {}
  const pivot = isRecord(transform.pivot) ? transform.pivot : {}
  return {
    x: numberValue(transform.x) + numberValue(size.width) * numberValue(transform.scaleX, 1) * numberValue(pivot.x),
    y: numberValue(transform.y) + numberValue(size.height) * numberValue(transform.scaleY, 1) * numberValue(pivot.y),
  }
}

function equivalentProjection(
  previous: PhotoCraftDocumentProjection,
  next: PhotoCraftDocumentProjection,
): boolean {
  if (previous.schemaVersion !== next.schemaVersion || previous.id !== next.id) return false
  if (JSON.stringify(previous.metadata) !== JSON.stringify(next.metadata)) return false
  if (JSON.stringify(previous.canvas) !== JSON.stringify(next.canvas)) return false
  if (JSON.stringify(previous.rootLayerIds) !== JSON.stringify(next.rootLayerIds)) return false
  if (!equivalentRecords(previous.layers, next.layers, (left, right) => JSON.stringify(left) === JSON.stringify(right))) return false
  if (!equivalentRecords(previous.assets, next.assets, equivalentAsset)) return false
  return JSON.stringify(previous.guides) === JSON.stringify(next.guides)
}

function equivalentRecords(
  previous: Record<string, { [key: string]: PhotoCraftJsonValue }>,
  next: Record<string, { [key: string]: PhotoCraftJsonValue }>,
  equivalent: (previous: { [key: string]: PhotoCraftJsonValue }, next: { [key: string]: PhotoCraftJsonValue }) => boolean,
): boolean {
  const previousIds = Object.keys(previous)
  const nextIds = Object.keys(next)
  if (previousIds.length !== nextIds.length) return false
  return previousIds.every((id) => {
    const previousRecord = previous[id]
    const nextRecord = next[id]
    return nextRecord !== undefined && previousRecord !== undefined && equivalent(previousRecord, nextRecord)
  })
}

function equivalentAsset(
  previous: { [key: string]: PhotoCraftJsonValue },
  next: { [key: string]: PhotoCraftJsonValue },
): boolean {
  for (const key of ['kind', 'mimeType', 'width', 'height', 'name']) {
    if (previous[key] !== next[key]) return false
  }
  const previousSource = isRecord(previous.source) ? previous.source : undefined
  const nextSource = isRecord(next.source) ? next.source : undefined
  if (!previousSource || !nextSource) return previous.source === next.source
  if (previousSource.kind !== nextSource.kind) return false
  if (previousSource.kind !== 'data') return JSON.stringify(previousSource) === JSON.stringify(nextSource)
  const previousData = typeof previousSource.data === 'string' ? previousSource.data : ''
  const nextData = typeof nextSource.data === 'string' ? nextSource.data : ''
  return previousData.length === nextData.length
    && previousData.slice(0, 64) === nextData.slice(0, 64)
    && previousData.slice(-64) === nextData.slice(-64)
}

function isIdentityMatrix(matrix: readonly number[]): boolean {
  return Math.abs(matrix[0]! - 1) < 1e-9
    && Math.abs(matrix[1]!) < 1e-9
    && Math.abs(matrix[2]!) < 1e-9
    && Math.abs(matrix[3]! - 1) < 1e-9
    && Math.abs(matrix[4]!) < 1e-9
    && Math.abs(matrix[5]!) < 1e-9
}

function toRgba(paint: unknown): [number, number, number, number] {
  if (!paint || typeof paint !== 'object' || !('kind' in paint) || paint.kind !== 'solid') {
    return [255, 255, 255, 255]
  }
  const color = 'color' in paint && typeof paint.color === 'string' ? paint.color : '#ffffff'
  if (color.toLowerCase() === 'transparent') return [0, 0, 0, 0]
  const hex = color.replace(/^#/, '')
  if (!/^[\da-f]{6}([\da-f]{2})?$/i.test(hex)) return [255, 255, 255, 255]
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
    hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) : 255,
  ]
}

function toPhotoCraftColor(paint: unknown): string {
  if (!paint || typeof paint !== 'object' || !('kind' in paint) || paint.kind !== 'solid') {
    return '#000000'
  }
  const color = 'color' in paint && typeof paint.color === 'string' ? paint.color : '#000000'
  const hex = color.replace(/^#/, '')
  return /^[\da-f]{6}([\da-f]{2})?$/i.test(hex) ? `#${hex.slice(0, 6)}` : '#000000'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function numberValue(value: unknown, fallback = 0): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback
  // canvas 记录是 JSON：宿主完全可能把尺寸写成 "800"。数字串按数值认，其余一律退默认值。
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : fallback
  }
  return fallback
}
