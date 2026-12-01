import type {
  BaseLayer,
  DocumentAsset,
  EditorDocument,
  EditorLayer,
  GroupLayer,
  ImageLayer,
  Paint,
  ShapeLayer,
  TextLayer,
} from '../document/types.js'
import { isBlendMode } from '../document/blend-modes.js'
import { legacyLayerSize, legacyTransform } from './legacy-transform.js'
import { parseLegacyCanvas } from './parse-legacy-canvas.js'
import type {
  LegacyImportOptions,
  LegacyImportResult,
  LegacyImportWarning,
  LegacyObject,
  LegacyRecord,
} from './types.js'

const TEXT_TYPES = new Set(['itext', 'textbox'])
const SHAPE_TYPES: Readonly<Record<string, ShapeLayer['shape']>> = {
  rect: 'rectangle',
  circle: 'ellipse',
  ellipse: 'ellipse',
  polygon: 'polygon',
  path: 'path',
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback
}

function solidPaint(value: unknown, fallback = 'transparent'): Paint {
  return { kind: 'solid', color: stringValue(value, fallback) }
}

function isRecord(value: unknown): value is LegacyRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function legacyId(object: LegacyObject, index: number, depth = 0): string {
  if (typeof object.raw.id === 'string' && object.raw.id.length > 0) {
    return object.raw.id
  }
  if (isRecord(object.raw.data)
    && typeof object.raw.data.id === 'string'
    && object.raw.data.id.length > 0) {
    return object.raw.data.id
  }
  return `legacy-layer-${depth}-${index}`
}

function isLocked(record: LegacyRecord): boolean {
  return [
    'lockMovementX',
    'lockMovementY',
    'lockRotation',
    'lockScalingX',
    'lockScalingY',
    'lockSkewingX',
    'lockSkewingY',
  ].some((property) => record[property] === true)
}

function baseLayer(
  object: LegacyObject,
  id: string,
  type: EditorLayer['type'],
  parentId: string | null,
): BaseLayer {
  const record = object.raw
  return {
    id,
    type,
    name: stringValue(record.name, object.type || id),
    parentId,
    visible: record.visible !== false,
    locked: isLocked(record),
    opacity: Math.min(1, Math.max(0, finiteNumber(record.opacity, 1))),
    blendMode: (() => {
      const value = stringValue(record.globalCompositeOperation, 'normal')
      return isBlendMode(value) ? value : 'normal'
    })(),
    size: legacyLayerSize(record),
    transform: legacyTransform(record),
  }
}

function mimeTypeForSource(source: string): string {
  const dataMime = /^data:([^;,]+)/i.exec(source)?.[1]
  if (dataMime) return dataMime

  const pathname = source.split(/[?#]/, 1)[0]?.toLowerCase() ?? ''
  if (pathname.endsWith('.png')) return 'image/png'
  if (pathname.endsWith('.jpg') || pathname.endsWith('.jpeg')) return 'image/jpeg'
  if (pathname.endsWith('.webp')) return 'image/webp'
  if (pathname.endsWith('.gif')) return 'image/gif'
  if (pathname.endsWith('.svg')) return 'image/svg+xml'
  return 'image/*'
}

function importImage(
  object: LegacyObject,
  id: string,
  parentId: string | null,
): { layer: ImageLayer; asset: DocumentAsset } | null {
  const source = object.raw.src
  if (typeof source !== 'string' || source.length === 0) return null

  const layer: ImageLayer = {
    ...baseLayer(object, id, 'image', parentId),
    type: 'image',
    assetId: `asset:${id}`,
  }
  const asset: DocumentAsset = {
    id: layer.assetId,
    kind: 'image',
    mimeType: mimeTypeForSource(source),
    source: source.startsWith('data:')
      ? { kind: 'data', data: source }
      : { kind: 'external', url: source },
    width: layer.size.width,
    height: layer.size.height,
  }
  return { layer, asset }
}

function textAlign(value: unknown): TextLayer['align'] {
  return value === 'center' || value === 'right' || value === 'justify'
    ? value
    : 'left'
}

function importText(
  object: LegacyObject,
  id: string,
  parentId: string | null,
): TextLayer {
  return {
    ...baseLayer(object, id, 'text', parentId),
    type: 'text',
    text: stringValue(object.raw.text, ''),
    fontFamily: stringValue(object.raw.fontFamily, 'sans-serif'),
    fontSize: finiteNumber(object.raw.fontSize, 16),
    fill: solidPaint(object.raw.fill, '#000000'),
    align: textAlign(object.raw.textAlign),
  }
}

function pathData(record: LegacyRecord): string | undefined {
  if (typeof record.path === 'string') return record.path
  if (Array.isArray(record.path)) return JSON.stringify(record.path)
  return undefined
}

function polygonPoints(record: LegacyRecord): Array<{ x: number; y: number }> | undefined {
  if (!Array.isArray(record.points)) return undefined
  const points: Array<{ x: number; y: number }> = []
  for (const point of record.points) {
    if (!isRecord(point)
      || typeof point.x !== 'number'
      || !Number.isFinite(point.x)
      || typeof point.y !== 'number'
      || !Number.isFinite(point.y)) {
      return undefined
    }
    points.push({ x: point.x, y: point.y })
  }
  return points
}

function importShape(
  object: LegacyObject,
  id: string,
  shape: ShapeLayer['shape'],
  parentId: string | null,
): ShapeLayer {
  const stroke = typeof object.raw.stroke === 'string'
    ? solidPaint(object.raw.stroke)
    : undefined

  return {
    ...baseLayer(object, id, 'shape', parentId),
    type: 'shape',
    shape,
    fill: solidPaint(object.raw.fill),
    ...(stroke ? { stroke } : {}),
    ...(typeof object.raw.strokeWidth === 'number'
      && Number.isFinite(object.raw.strokeWidth)
      ? { strokeWidth: object.raw.strokeWidth }
      : {}),
    ...(shape === 'path' && pathData(object.raw)
      ? { pathData: pathData(object.raw) }
      : {}),
    ...(shape === 'polygon' && polygonPoints(object.raw)
      ? { points: polygonPoints(object.raw) }
      : {}),
  }
}

function importGroup(
  object: LegacyObject,
  id: string,
  parentId: string | null,
): GroupLayer {
  return {
    ...baseLayer(object, id, 'group', parentId),
    type: 'group',
    childIds: [],
  }
}

function gradientStops(value: unknown): Array<{ offset: number; color: string }> | null {
  if (!Array.isArray(value) || value.length === 0) return null
  const stops: Array<{ offset: number; color: string }> = []
  for (const stop of value) {
    if (!isRecord(stop)
      || typeof stop.offset !== 'number'
      || !Number.isFinite(stop.offset)
      || typeof stop.color !== 'string') {
      return null
    }
    stops.push({ offset: stop.offset, color: stop.color })
  }
  return stops
}

function backgroundPaint(
  background: LegacyRecord | null,
  fallbackColor: string | null,
  canvasWidth: number,
  canvasHeight: number,
): { paint: Paint; asset?: DocumentAsset; valid: boolean } {
  const fallback = solidPaint(fallbackColor)
  if (!background) return { paint: fallback, valid: true }

  const type = typeof background.type === 'string'
    ? background.type.toLowerCase()
    : ''
  if (type === 'linear' || type === 'radial') {
    const stops = gradientStops(background.colorStops)
    if (!stops || !isRecord(background.coords)) {
      return { paint: fallback, valid: false }
    }
    const coords = background.coords
    if (type === 'linear') {
      const x1 = finiteNumber(coords.x1, 0)
      const y1 = finiteNumber(coords.y1, 0)
      const x2 = finiteNumber(coords.x2, canvasWidth)
      const y2 = finiteNumber(coords.y2, 0)
      return {
        paint: {
          kind: 'linear-gradient',
          angle: Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI,
          stops,
        },
        valid: true,
      }
    }

    const centerX = finiteNumber(coords.x2, finiteNumber(coords.x1, 0))
    const centerY = finiteNumber(coords.y2, finiteNumber(coords.y1, 0))
    const radius = finiteNumber(coords.r2, finiteNumber(coords.r1, 0))
    if (radius <= 0) return { paint: fallback, valid: false }
    return {
      paint: {
        kind: 'radial-gradient',
        center: {
          x: centerX / canvasWidth,
          y: centerY / canvasHeight,
        },
        radius: radius / Math.max(canvasWidth, canvasHeight),
        stops,
      },
      valid: true,
    }
  }

  if (type === 'pattern') {
    const source = background.source
    if (typeof source !== 'string' || source.length === 0) {
      return { paint: fallback, valid: false }
    }
    const repeat = background.repeat === 'repeat-x'
      || background.repeat === 'repeat-y'
      || background.repeat === 'no-repeat'
      ? background.repeat
      : 'repeat'
    const transform = Array.isArray(background.patternTransform)
      && background.patternTransform.every((value) => (
        typeof value === 'number' && Number.isFinite(value)
      ))
      ? background.patternTransform as number[]
      : undefined
    const assetId = 'asset:legacy-background-pattern'
    return {
      paint: {
        kind: 'pattern',
        assetId,
        repeat,
        offset: {
          x: finiteNumber(background.offsetX, 0),
          y: finiteNumber(background.offsetY, 0),
        },
        ...(transform ? { transform } : {}),
      },
      asset: {
        id: assetId,
        kind: 'image',
        mimeType: mimeTypeForSource(source),
        source: source.startsWith('data:')
          ? { kind: 'data', data: source }
          : { kind: 'external', url: source },
      },
      valid: true,
    }
  }

  if (typeof background.color === 'string') {
    return { paint: solidPaint(background.color), valid: true }
  }
  return { paint: fallback, valid: false }
}

export function importLegacyDocument(
  input: unknown,
  options: LegacyImportOptions,
): LegacyImportResult {
  const parsed = parseLegacyCanvas(input)
  if (!parsed.ok) return parsed

  const now = options.now ?? new Date().toISOString()
  const layers: Record<string, EditorLayer> = {}
  const assets: Record<string, DocumentAsset> = {}
  const rootLayerIds: string[] = []
  const warnings: LegacyImportWarning[] = []
  const legacyObjects: Array<{ path: string; raw: LegacyRecord }> = []

  function visit(
    object: LegacyObject,
    index: number,
    depth: number,
    path: string,
    parentId: string | null,
  ): string | null {
    const id = legacyId(object, index, depth)
    legacyObjects.push({ path, raw: object.raw })
    if (layers[id]) {
      warnings.push({
        code: 'duplicate-layer-id',
        path,
        objectId: id,
        message: `Skipped duplicate layer ID: ${id}`,
      })
      return null
    }

    let layer: EditorLayer | null = null
    if (object.normalizedType === 'group') {
      const group = importGroup(object, id, parentId)
      layers[id] = group
      const children = Array.isArray(object.raw.objects) ? object.raw.objects : []
      for (const [childIndex, rawChild] of children.entries()) {
        if (!isRecord(rawChild)) continue
        const childType = typeof rawChild.type === 'string' ? rawChild.type : ''
        const childId = visit({
          type: childType,
          normalizedType: childType.toLowerCase(),
          raw: rawChild,
        }, childIndex, depth + 1, `${path}.objects[${childIndex}]`, id)
        if (childId) group.childIds.push(childId)
      }
      return id
    }
    if (object.normalizedType === 'image') {
      const imported = importImage(object, id, parentId)
      if (!imported) {
        warnings.push({
          code: 'missing-image-source',
          path: `${path}.src`,
          objectId: id,
          message: 'Skipped image without a source',
        })
        return null
      }
      layer = imported.layer
      assets[imported.asset.id] = imported.asset
    } else if (TEXT_TYPES.has(object.normalizedType)) {
      layer = importText(object, id, parentId)
    } else {
      const shape = SHAPE_TYPES[object.normalizedType]
      if (shape) layer = importShape(object, id, shape, parentId)
    }

    if (!layer) {
      warnings.push({
        code: 'unsupported-object',
        path,
        objectId: id,
        message: `Unsupported Fabric object type: ${object.type || '(missing)'}`,
      })
      return null
    }
    layers[id] = layer
    return id
  }

  for (const [index, object] of parsed.value.main.objects.entries()) {
    const id = visit(object, index, 0, `$.main.objects[${index}]`, null)
    if (id) rootLayerIds.push(id)
  }

  const importedBackground = backgroundPaint(
    parsed.value.background,
    parsed.value.backgroundColor,
    parsed.value.width,
    parsed.value.height,
  )
  if (importedBackground.asset) {
    assets[importedBackground.asset.id] = importedBackground.asset
  }
  if (!importedBackground.valid) {
    warnings.push({
      code: 'invalid-background',
      path: '$.background',
      message: 'Invalid legacy background; used backgroundColor fallback',
    })
  }

  const document: EditorDocument = {
    schemaVersion: 1,
    id: options.documentId,
    metadata: { name: options.name, createdAt: now, updatedAt: now },
    canvas: {
      width: parsed.value.width,
      height: parsed.value.height,
      background: importedBackground.paint,
    },
    rootLayerIds,
    layers,
    assets,
    guides: [],
    extensionData: {
      'canvasforge.legacy.fabric': {
        background: parsed.value.background,
        objects: legacyObjects,
      },
    },
  }

  return { ok: true, document, warnings }
}
