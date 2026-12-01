/**
 * WARP-04：AI 候选契约与确定性 Mock。
 *
 * 重点锁三件事：**过期/失配必须被拒**、**候选无权改网格结构**、
 * **低置信度必须可被识别**（不能静默当成功）。
 */

import { describe, expect, it } from 'vitest'

import { createLocalWarpDefinition } from '../../src/core/index.js'
import {
  WARP_CANDIDATE_LOW_CONFIDENCE,
  applyGridCandidate,
  isLowConfidence,
  validateWarpCandidate,
  type WarpGridCandidate,
} from '../../src/react/warp/warp-candidate.js'
import {
  createMockWarpCandidateProvider,
  createWarpCandidateRequest,
} from '../../src/react/warp/warp-candidate-provider.js'

function definition(columns = 3, rows = 3) {
  const controlPoints = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const source = { x: (column / (columns - 1)) * 120, y: (row / (rows - 1)) * 80 }
      controlPoints.push({ id: `grid:${column}:${row}`, column, row, source })
    }
  }
  return createLocalWarpDefinition({
    sourceAssetId: 'asset-1',
    sourceRevision: 'rev-1',
    documentId: 'doc-1',
    layerId: 'layer-1',
    space: 'layer',
    bounds: { x: 0, y: 0, width: 120, height: 80 },
    columns,
    rows,
    controlPoints,
    baseRevision: '3',
  })
}

const BINDING = {
  documentId: 'doc-1',
  baseRevision: '3',
  layerId: 'layer-1',
  sourceAssetId: 'asset-1',
  sourceRevision: 'rev-1',
}

function candidate(overrides: Partial<WarpGridCandidate> = {}): WarpGridCandidate {
  const def = definition()
  return {
    kind: 'candidateWarp',
    candidateId: 'cand-1',
    binding: { ...BINDING },
    provenance: { providerId: 'mock', runId: 'run-1', capabilityVersion: 1 },
    baseWarpRevision: def.warpRevision,
    controlPoints: def.controlPoints.map((point) => ({ id: point.id, position: { ...point.position } })),
    confidence: 0.9,
    status: 'preview',
    ...overrides,
  }
}

const CURRENT = {
  currentDocumentId: 'doc-1',
  currentRevision: '3',
  currentLayerId: 'layer-1',
  currentSourceAssetId: 'asset-1',
  currentSourceRevision: 'rev-1',
  currentWarpRevision: 0,
}

describe('validateWarpCandidate', () => {
  it('accepts a matching candidate', () => {
    expect(validateWarpCandidate({ candidate: candidate(), ...CURRENT })).toEqual({ ok: true })
  })

  it('rejects a candidate from another document', () => {
    const result = validateWarpCandidate({ candidate: candidate(), ...CURRENT, currentDocumentId: 'doc-2' })
    expect(result).toMatchObject({ ok: false, code: 'wrong-document' })
  })

  it('rejects when the document revision moved on', () => {
    const result = validateWarpCandidate({ candidate: candidate(), ...CURRENT, currentRevision: '4' })
    expect(result).toMatchObject({ ok: false, code: 'stale-revision' })
  })

  it('rejects when the source asset was replaced', () => {
    const result = validateWarpCandidate({ candidate: candidate(), ...CURRENT, currentSourceRevision: 'rev-2' })
    expect(result).toMatchObject({ ok: false, code: 'stale-revision' })
  })

  it('rejects when the local grid changed since the request', () => {
    // 用户在接受前又拖了控制点 ⇒ 候选描述的已是旧网格。
    const result = validateWarpCandidate({ candidate: candidate(), ...CURRENT, currentWarpRevision: 2 })
    expect(result).toMatchObject({ ok: false, code: 'stale-warp-revision' })
  })

  it('rejects an expired candidate', () => {
    const expired = candidate({
      provenance: { providerId: 'mock', runId: 'run-1', capabilityVersion: 1, expiresAt: '2020-01-01T00:00:00Z' },
    })
    const result = validateWarpCandidate({ candidate: expired, ...CURRENT, now: new Date('2026-10-30T00:00:00Z') })
    expect(result).toMatchObject({ ok: false, code: 'expired' })
  })

  it('rejects an out-of-range confidence instead of trusting it', () => {
    expect(validateWarpCandidate({ candidate: candidate({ confidence: 1.5 }), ...CURRENT }))
      .toMatchObject({ ok: false, code: 'invalid-confidence' })
  })
})

describe('applyGridCandidate', () => {
  it('replaces control positions and bumps the warp revision', () => {
    const def = definition()
    const moved = candidate({
      controlPoints: def.controlPoints.map((point) => (
        point.id === 'grid:1:1' ? { id: point.id, position: { x: 70, y: 50 } } : { id: point.id, position: { ...point.position } }
      )),
    })
    const result = applyGridCandidate(def, moved)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.definition.controlPoints.find((point) => point.id === 'grid:1:1')!.position).toEqual({ x: 70, y: 50 })
    expect(result.definition.warpRevision).toBe(def.warpRevision + 1)
  })

  it('keeps the grid topology untouched — a model may not resize the grid', () => {
    const def = definition()
    const result = applyGridCandidate(def, candidate())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.definition.columns).toBe(def.columns)
    expect(result.definition.rows).toBe(def.rows)
    expect(result.definition.controlPoints).toHaveLength(def.controlPoints.length)
    expect(result.definition.bounds).toEqual(def.bounds)
  })

  it('refuses a partial candidate rather than silently leaving stale positions', () => {
    // 缺控制点会留下旧位置，制造"部分变形"的假象。
    const def = definition()
    const partial = candidate({ controlPoints: def.controlPoints.slice(0, 4).map((point) => ({ id: point.id, position: { ...point.position } })) })
    const result = applyGridCandidate(def, partial)
    expect(result).toMatchObject({ ok: false, code: 'unknown-control-point' })
  })
})

describe('mock provider', () => {
  it('is deterministic for the same request', async () => {
    const provider = createMockWarpCandidateProvider()
    const def = definition()
    const request = createWarpCandidateRequest({ definition: def, documentId: 'doc-1', baseRevision: '3', capabilityVersion: 1 })
    const first = await provider.propose(request)
    const second = await provider.propose(request)
    expect(second.controlPoints).toEqual(first.controlPoints)
  })

  it('keeps the four corners fixed so the candidate stays a valid grid', async () => {
    const provider = createMockWarpCandidateProvider()
    const def = definition()
    const request = createWarpCandidateRequest({ definition: def, documentId: 'doc-1', baseRevision: '3', capabilityVersion: 1 })
    const result = await provider.propose(request)
    for (const point of def.controlPoints) {
      const isCorner = (point.column === 0 || point.column === def.columns - 1)
        && (point.row === 0 || point.row === def.rows - 1)
      if (!isCorner) continue
      const proposed = result.controlPoints.find((entry) => entry.id === point.id)!
      expect(proposed.position).toEqual(point.position)
    }
  })

  it('produces a candidate that passes validation and applies cleanly', async () => {
    const provider = createMockWarpCandidateProvider()
    const def = definition()
    const request = createWarpCandidateRequest({ definition: def, documentId: 'doc-1', baseRevision: '3', capabilityVersion: 1 })
    const result = await provider.propose(request)
    expect(validateWarpCandidate({ candidate: result, ...CURRENT })).toEqual({ ok: true })
    expect(applyGridCandidate(def, result).ok).toBe(true)
  })

  it('carries provenance and a stable candidate id', async () => {
    const provider = createMockWarpCandidateProvider({ id: 'mock-x' })
    const def = definition()
    const request = createWarpCandidateRequest({ definition: def, documentId: 'doc-1', baseRevision: '3', capabilityVersion: 1 })
    const result = await provider.propose(request)
    expect(result.provenance.providerId).toBe('mock-x')
    expect(result.candidateId).toContain('doc-1')
  })
})

describe('low confidence', () => {
  it('flags candidates below the threshold so the UI can warn', () => {
    expect(isLowConfidence(candidate({ confidence: WARP_CANDIDATE_LOW_CONFIDENCE - 0.1 }))).toBe(true)
    expect(isLowConfidence(candidate({ confidence: WARP_CANDIDATE_LOW_CONFIDENCE + 0.1 }))).toBe(false)
  })
})

describe('createWarpCandidateRequest', () => {
  it('carries geometry but no viewport or pixel data', () => {
    const def = definition()
    const request = createWarpCandidateRequest({ definition: def, documentId: 'doc-1', baseRevision: '3', capabilityVersion: 1 })
    expect(request.grid.controlPoints).toHaveLength(9)
    expect(request.sourceSize).toEqual({ width: 120, height: 80 })
    // 请求必须脱离 viewport：不含 zoom/pan 之类的字段。
    expect(JSON.stringify(request)).not.toMatch(/zoom|pan|viewport/i)
  })
})
