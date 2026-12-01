import { describe, expect, it } from 'vitest'

import {
  WARP_ALGORITHM_VERSION,
  WARP_CAPABILITY_RULE_GRID,
  WARP_CAPABILITY_SELECTION_MASK,
  WARP_CAPABILITY_TRANSFORM_COMPOSE,
  collectLocalWarpErrorCodes,
  createLocalWarpDefinition,
  createLocalWarpGrid,
  computeLocalWarpAffectedArea,
  isLocalWarpPointAffected,
  isValidLocalWarpDefinition,
  validateLocalWarpDefinition,
  type CreateLocalWarpDefinitionInput,
  type LocalWarpControlPointInput,
  type LocalWarpRect,
} from '../../../src/core/warp/index.js'

/**
 * WARP-01 契约：LocalWarpDefinition 的创建、坐标空间联动与 fail-closed 校验。
 *
 * 设备无关常量：源资产 960×640，网格 bounds = (100, 80, 400, 300)，3×2 网格（4 列 3 行？不 ——
 * 3 列 2 行），共 6 个控制点。所有断言只依赖纯数据，不涉及 DOM/引擎。
 */
const BOUNDS: LocalWarpRect = { x: 100, y: 80, width: 400, height: 300 }

/** 按 3 列 2 行的规则网格生成控制点（行列下标即源坐标节点）。 */
function gridPoints(columns = 3, rows = 2, bounds: LocalWarpRect = BOUNDS): LocalWarpControlPointInput[] {
  const points: LocalWarpControlPointInput[] = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      points.push({
        id: `p-${column}-${row}`,
        column,
        row,
        source: {
          x: bounds.x + (bounds.width * column) / (columns - 1),
          y: bounds.y + (bounds.height * row) / (rows - 1),
        },
      })
    }
  }
  return points
}

function baseInput(overrides: Partial<CreateLocalWarpDefinitionInput> = {}): CreateLocalWarpDefinitionInput {
  return {
    sourceAssetId: 'asset-9',
    sourceRevision: 'rev-3',
    documentId: 'doc-a',
    layerId: 'layer-1',
    space: 'layer',
    bounds: BOUNDS,
    columns: 3,
    rows: 2,
    controlPoints: gridPoints(),
    baseRevision: 'doc-rev-7',
    ...overrides,
  }
}

/** 期望校验失败并返回全部错误码。 */
function expectInvalid(value: unknown): string[] {
  const result = validateLocalWarpDefinition(value)
  expect(result.ok).toBe(false)
  if (result.ok) throw new Error('expected validation to fail')
  return collectLocalWarpErrorCodes(result)
}

describe('local warp definition — creation', () => {
  it('creates a validated definition with frozen defaults', () => {
    const definition = createLocalWarpDefinition(baseInput())
    const result = validateLocalWarpDefinition(definition)
    expect(result).toEqual({ ok: true, value: definition })
    expect(isValidLocalWarpDefinition(definition)).toBe(true)
    expect(definition.interpolation).toBe('bilinear-grid')
    expect(definition.edgeMode).toBe('clamp')
    expect(definition.influence).toBe('mask')
    expect(definition.previewQuality).toBe('draft')
    expect(definition.renderQuality).toBe('high')
    expect(definition.algorithmVersion).toBe(WARP_ALGORITHM_VERSION)
    expect(definition.warpRevision).toBe(0)
    expect(definition.capabilities.required).toEqual([WARP_CAPABILITY_RULE_GRID, WARP_CAPABILITY_TRANSFORM_COMPOSE])
  })

  it('defaults each control point position to its source coordinate', () => {
    const definition = createLocalWarpDefinition(baseInput())
    expect(definition.controlPoints).toHaveLength(6)
    for (const point of definition.controlPoints) {
      expect(point.position).toEqual(point.source)
    }
    expect(definition.controlPoints[0]).toEqual({
      id: 'p-0-0',
      column: 0,
      row: 0,
      source: { x: 100, y: 80 },
      position: { x: 100, y: 80 },
    })
  })

  it('declares selection-mask capability only when a mask or selection is bound', () => {
    const plain = createLocalWarpDefinition(baseInput())
    expect(plain.capabilities.optional).toEqual([])
    const withMask = createLocalWarpDefinition(baseInput({ maskAssetId: 'mask-1' }))
    expect(withMask.capabilities.optional).toContain(WARP_CAPABILITY_SELECTION_MASK)
    const withWeight = createLocalWarpDefinition(baseInput({
      controlPoints: gridPoints().map((point, index) => (index === 0 ? { ...point, weight: 0.5 } : point)),
    }))
    expect(withWeight.capabilities.optional).toContain('warp.control-weight')
  })

  it('copies control point inputs instead of aliasing caller objects', () => {
    const mutableInput = baseInput()
    const definition = createLocalWarpDefinition(mutableInput)
    // 调用方持有可变的局部副本（显式放宽只读）：用于验证工厂做了深拷贝，而不是引用同一对象。
    const original = mutableInput.controlPoints[0]! as { source: { x: number; y: number } }
    original.source.x = -999
    expect(definition.controlPoints[0]!.source.x).toBe(100)
  })
})

describe('local warp definition — coordinate spaces', () => {
  it('accepts layer space without selection binding', () => {
    const definition = createLocalWarpDefinition(baseInput({ space: 'layer' }))
    expect(validateLocalWarpDefinition(definition).ok).toBe(true)
  })

  it('requires selectionRevision for document-selection space', () => {
    const definition = createLocalWarpDefinition(baseInput({
      space: 'document-selection',
      layerId: undefined,
      bounds: { x: 0, y: 0, width: 960, height: 640 },
      controlPoints: gridPoints(3, 2, { x: 0, y: 0, width: 960, height: 640 }),
      maskAssetId: 'mask-1',
    }))
    expect(expectInvalid(definition)).toEqual(['selection-required'])
  })

  it('requires a mask or selection definition for document-selection space', () => {
    const definition = createLocalWarpDefinition(baseInput({
      space: 'document-selection',
      bounds: { x: 0, y: 0, width: 960, height: 640 },
      controlPoints: gridPoints(3, 2, { x: 0, y: 0, width: 960, height: 640 }),
      selectionRevision: 'selection-rev-2',
    }))
    const errors = expectInvalid(definition)
    expect(errors).toEqual(['selection-required'])
    const result = validateLocalWarpDefinition(definition)
    if (!result.ok) {
      expect(result.errors[0]!.path).toBe('maskAssetId')
      expect(result.errors[0]!.message).toContain('maskAssetId')
    }
  })

  it('rejects warp-bounds influence inside document-selection space', () => {
    const definition = createLocalWarpDefinition(baseInput({
      space: 'document-selection',
      bounds: { x: 0, y: 0, width: 960, height: 640 },
      controlPoints: gridPoints(3, 2, { x: 0, y: 0, width: 960, height: 640 }),
      selectionRevision: 'selection-rev-2',
      maskAssetId: 'mask-1',
      influence: 'warp-bounds',
    }))
    const result = validateLocalWarpDefinition(definition)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors).toEqual([
        { code: 'selection-required', path: 'influence', message: 'document-selection 空间必须使用 influence = mask' },
      ])
    }
  })

  it('accepts document-selection space bound to a mask and selection revision', () => {
    const definition = createLocalWarpDefinition(baseInput({
      space: 'document-selection',
      bounds: { x: 0, y: 0, width: 960, height: 640 },
      controlPoints: gridPoints(3, 2, { x: 0, y: 0, width: 960, height: 640 }),
      selectionRevision: 'selection-rev-2',
      maskAssetId: 'mask-1',
    }))
    expect(validateLocalWarpDefinition(definition).ok).toBe(true)
    expect(definition.space).toBe('document-selection')
  })

  it('accepts document-selection space bound to a selection definition instead of a mask', () => {
    const definition = createLocalWarpDefinition(baseInput({
      space: 'document-selection',
      bounds: { x: 0, y: 0, width: 960, height: 640 },
      controlPoints: gridPoints(3, 2, { x: 0, y: 0, width: 960, height: 640 }),
      selectionRevision: 'selection-rev-2',
      selectionDefinition: { kind: 'vector', path: [], fillRule: 'nonzero' },
    }))
    expect(validateLocalWarpDefinition(definition).ok).toBe(true)
  })

  it('rejects an unknown coordinate space', () => {
    const definition = { ...createLocalWarpDefinition(baseInput()), space: 'viewport' }
    expect(expectInvalid(definition)).toEqual(['invalid-type'])
  })
})

describe('local warp definition — validation failures (fail closed)', () => {
  it('reports missing identity fields', () => {
    const definition = createLocalWarpDefinition(baseInput())
    const broken: Record<string, unknown> = { ...definition }
    delete broken.documentId
    delete broken.sourceAssetId
    delete broken.sourceRevision
    delete broken.baseRevision
    const codes = expectInvalid(broken)
    expect(codes).toEqual(['missing-field'])
    const result = validateLocalWarpDefinition(broken)
    if (!result.ok) {
      expect(result.errors.map((error) => error.path)).toEqual([
        'documentId',
        'sourceAssetId',
        'sourceRevision',
        'baseRevision',
      ])
    }
  })

  it('reports an empty revision string as invalid-revision', () => {
    const definition = { ...createLocalWarpDefinition(baseInput()), sourceRevision: '   ' }
    expect(expectInvalid(definition)).toEqual(['invalid-revision'])
  })

  it('rejects a non-object definition without throwing', () => {
    expect(validateLocalWarpDefinition(null)).toEqual({
      ok: false,
      errors: [{ code: 'invalid-type', path: '', message: '局部变形定义必须是对象' }],
    })
    expect(expectInvalid('warp')).toEqual(['invalid-type'])
    expect(expectInvalid([])).toEqual(['invalid-type'])
  })

  it('rejects degenerate bounds', () => {
    const definition = createLocalWarpDefinition(baseInput({ bounds: { x: 0, y: 0, width: 0, height: 300 } }))
    expect(expectInvalid(definition)).toContain('invalid-number')
    const nanBounds = createLocalWarpDefinition(baseInput({ bounds: { x: Number.NaN, y: 0, width: 10, height: 10 } }))
    expect(expectInvalid(nanBounds)).toContain('invalid-number')
  })

  it('rejects grid sizes outside [2, max]', () => {
    const tooSmall = createLocalWarpDefinition(baseInput({ columns: 1, rows: 2, controlPoints: gridPoints(1, 2) }))
    expect(expectInvalid(tooSmall)).toContain('grid-too-small')
    const tooLarge = createLocalWarpDefinition(baseInput({ columns: 65, rows: 2, controlPoints: [] }))
    expect(expectInvalid(tooLarge)).toContain('grid-too-large')
    const fractional = createLocalWarpDefinition(baseInput({ columns: 2.5, rows: 2, controlPoints: gridPoints() }))
    expect(expectInvalid(fractional)).toContain('invalid-number')
  })

  it('rejects a control point count that does not match columns × rows', () => {
    const definition = createLocalWarpDefinition(baseInput({ controlPoints: gridPoints().slice(0, 5) }))
    const result = validateLocalWarpDefinition(definition)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors).toHaveLength(1)
      expect(result.errors[0]).toMatchObject({ code: 'invalid-topology', path: 'controlPoints' })
      expect(result.errors[0]!.message).toContain('6')
      expect(result.errors[0]!.message).toContain('5')
    }
  })

  it('rejects duplicate control point ids', () => {
    const points = gridPoints()
    points[3] = { ...points[3]!, id: 'p-0-0' }
    const definition = createLocalWarpDefinition(baseInput({ controlPoints: points }))
    expect(expectInvalid(definition)).toEqual(['duplicate-control-point-id'])
  })

  it('rejects control points outside the grid indices', () => {
    const points = gridPoints()
    points[0] = { ...points[0]!, column: 3 }
    const definition = createLocalWarpDefinition(baseInput({ controlPoints: points }))
    const codes = expectInvalid(definition)
    // 越界下标单独报错，并且不被误报成节点缺失/重复。
    expect(codes).toEqual(['control-point-out-of-grid', 'control-point-missing'])
  })

  it('rejects negative control point indices', () => {
    const points = gridPoints().map((point) => ({ ...point, row: point.row - 1 }))
    const definition = createLocalWarpDefinition(baseInput({ controlPoints: points }))
    expect(expectInvalid(definition)).toContain('control-point-out-of-grid')
  })

  it('rejects source coordinates outside the grid bounds', () => {
    const points = gridPoints()
    points[0] = { ...points[0]!, source: { x: 10, y: 10 } }
    const definition = createLocalWarpDefinition(baseInput({ controlPoints: points }))
    expect(expectInvalid(definition)).toEqual(['control-point-outside-source'])
  })

  it('allows the current position to be dragged outside the grid bounds', () => {
    const points = gridPoints()
    points[0] = { ...points[0]!, position: { x: 5000, y: -4000 } }
    const definition = createLocalWarpDefinition(baseInput({ controlPoints: points }))
    expect(validateLocalWarpDefinition(definition).ok).toBe(true)
  })

  it('rejects non-finite control point coordinates', () => {
    const points = gridPoints()
    points[0] = { ...points[0]!, position: { x: Number.POSITIVE_INFINITY, y: 0 } }
    const definition = createLocalWarpDefinition(baseInput({ controlPoints: points }))
    expect(expectInvalid(definition)).toEqual(['invalid-number'])
  })

  it('rejects a weight outside [0, 1]', () => {
    const points = gridPoints()
    points[1] = { ...points[1]!, weight: 1.5 }
    const definition = createLocalWarpDefinition(baseInput({ controlPoints: points }))
    expect(expectInvalid(definition)).toEqual(['invalid-number'])
  })

  it('rejects interpolation algorithms that are only reserved extension slots', () => {
    const definition = createLocalWarpDefinition(baseInput({ interpolation: 'thin-plate-spline' }))
    const result = validateLocalWarpDefinition(definition)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors[0]).toMatchObject({ code: 'unsupported-interpolation', path: 'interpolation' })
      expect(result.errors[0]!.message).toContain('bilinear-grid')
    }
  })

  it('rejects unknown required capabilities but lets unknown optional ones through', () => {
    const definition = createLocalWarpDefinition(baseInput())
    const unknownRequired = {
      ...definition,
      capabilities: { required: [...definition.capabilities.required, 'warp.depth-3d'], optional: [] },
    }
    expect(expectInvalid(unknownRequired)).toEqual(['unsupported-capability'])
    const unknownOptional = {
      ...definition,
      capabilities: { required: [...definition.capabilities.required], optional: ['vendor.future'] },
    }
    expect(validateLocalWarpDefinition(unknownOptional).ok).toBe(true)
  })

  it('rejects quality, edge mode and influence values outside the frozen whitelists', () => {
    expect(expectInvalid({ ...createLocalWarpDefinition(baseInput()), previewQuality: 'ultra' })).toEqual(['invalid-quality'])
    expect(expectInvalid({ ...createLocalWarpDefinition(baseInput()), renderQuality: 'nearest' })).toEqual(['invalid-quality'])
    expect(expectInvalid({ ...createLocalWarpDefinition(baseInput()), edgeMode: 'mirror' })).toEqual(['invalid-edge-mode'])
    expect(expectInvalid({ ...createLocalWarpDefinition(baseInput()), influence: 'layer' })).toEqual(['invalid-influence'])
  })

  it('rejects an algorithm version that does not match the contract', () => {
    const definition = { ...createLocalWarpDefinition(baseInput()), algorithmVersion: 99 }
    expect(expectInvalid(definition)).toEqual(['invalid-number'])
  })

  it('rejects a missing or invalid warpRevision', () => {
    const definition = createLocalWarpDefinition(baseInput())
    const broken: Record<string, unknown> = { ...definition }
    delete broken.warpRevision
    expect(expectInvalid(broken)).toEqual(['missing-field'])
    expect(expectInvalid({ ...definition, warpRevision: -1 })).toEqual(['invalid-number'])
  })

  it('collects every failing stage in a stable order', () => {
    const points = gridPoints()
    points[0] = { ...points[0]!, id: points[1]!.id, position: { x: Number.NaN, y: 0 } }
    const definition = createLocalWarpDefinition(baseInput({
      controlPoints: points,
      interpolation: 'mls-affine',
    }))
    const codes = expectInvalid(definition)
    // 同一控制点内先报坐标数值、再报重复 ID；阶段之间保持「字段 → 网格 → 控制点 → 能力」顺序。
    expect(codes).toEqual(['invalid-number', 'duplicate-control-point-id', 'unsupported-interpolation'])
  })

  it('collectLocalWarpErrorCodes is empty for a valid definition', () => {
    const result = validateLocalWarpDefinition(createLocalWarpDefinition(baseInput()))
    expect(collectLocalWarpErrorCodes(result)).toEqual([])
  })
})

describe('local warp definition — geometry helpers stay quality independent', () => {
  it('keeps grid topology identical across quality levels', () => {
    const draft = createLocalWarpDefinition(baseInput({ previewQuality: 'draft', renderQuality: 'draft' }))
    const high = createLocalWarpDefinition(baseInput({ previewQuality: 'high', renderQuality: 'high' }))
    expect(createLocalWarpGrid(high.bounds, high.columns, high.rows))
      .toEqual(createLocalWarpGrid(draft.bounds, draft.columns, draft.rows))
    expect(computeLocalWarpAffectedArea(high)).toEqual(computeLocalWarpAffectedArea(draft))
    expect(isLocalWarpPointAffected(high, { x: 150, y: 150 })).toBe(isLocalWarpPointAffected(draft, { x: 150, y: 150 }))
  })
})