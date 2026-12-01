import { describe, expect, it } from 'vitest'

import {
  SELECTION_COVERAGE_MAX,
  SELECTION_COVERAGE_MIN,
  clampSelectionCoverage,
  combineSelectionCoverage,
  combineSelectionRasters,
  createSelectionRaster,
  selectionOperationToMaskCombine,
} from '../../../src/core/selection/index.js'

/**
 * CUT-01A 契约：coverage 统一 0–255 整数 + 布尔运算细则。
 *
 * 数值 golden 直接对齐 Rust `mask-combine` 的单测
 * （experiments/rust-wasm-image-processor/rust-processor/src/lib.rs:
 * `combines_masks_with_the_four_set_operations_on_coverage`）：
 * base = [0, 64, 200, 255]，other = [255, 0, 100, 255]。
 * 这保证 JS 预览与 Rust 写回逐位一致，而不是"看起来差不多"。
 */
describe('selection coverage contract', () => {
  it('exposes the frozen 0-255 range', () => {
    expect(SELECTION_COVERAGE_MIN).toBe(0)
    expect(SELECTION_COVERAGE_MAX).toBe(255)
  })

  it('clamps and rounds every input deterministically', () => {
    // 四舍五入（.5 向上）后再 clamp。
    expect(clampSelectionCoverage(127.4)).toBe(127)
    expect(clampSelectionCoverage(127.5)).toBe(128)
    expect(clampSelectionCoverage(254.6)).toBe(255)
    expect(clampSelectionCoverage(-3)).toBe(0)
    expect(clampSelectionCoverage(300)).toBe(255)
    // 非有限值不抛错：NaN→0，±∞→边界。
    expect(clampSelectionCoverage(Number.NaN)).toBe(0)
    expect(clampSelectionCoverage(Number.POSITIVE_INFINITY)).toBe(255)
    expect(clampSelectionCoverage(Number.NEGATIVE_INFINITY)).toBe(0)
  })

  it('matches the Rust mask-combine golden table', () => {
    const base = [0, 64, 200, 255]
    const other = [255, 0, 100, 255]
    const apply = (operation: 'replace' | 'add' | 'subtract' | 'intersect') =>
      base.map((value, index) => combineSelectionCoverage(operation, value, other[index]!))

    expect(apply('replace')).toEqual([255, 0, 100, 255])
    // add = union = max。
    expect(apply('add')).toEqual([255, 64, 200, 255])
    expect(apply('intersect')).toEqual([0, 0, 100, 255])
    // subtract = round(A·(1−B/255))：200·(1−100/255)=121.57→122。
    expect(apply('subtract')).toEqual([0, 64, 122, 0])
  })

  it('keeps soft edges stable when the same overlay is added twice (max, not sum)', () => {
    for (const value of [0, 1, 32, 64, 128, 192, 254, 255]) {
      expect(combineSelectionCoverage('add', value, value), `add(${value}, ${value}) 必须幂等`).toBe(value)
    }
    // 对照朴素相加：128 的软边叠两次会变成 255（亮边），max 应保持 128。
    const naive = clampSelectionCoverage(128 + 128)
    expect(naive).toBe(255)
    expect(combineSelectionCoverage('add', 128, 128)).toBe(128)
  })

  it('keeps the soft edge unchanged when the same raster is added repeatedly', () => {
    const edge = createSelectionRaster(3, 1, [64, 128, 192])
    const once = combineSelectionRasters('add', edge, edge)
    const twice = combineSelectionRasters('add', once, edge)
    expect([...once.coverage]).toEqual([64, 128, 192])
    expect([...twice.coverage]).toEqual([64, 128, 192])
  })

  it('is commutative for add/intersect and associative for max/min', () => {
    const values = [0, 37, 128, 255]
    for (const a of values) {
      for (const b of values) {
        expect(combineSelectionCoverage('add', a, b)).toBe(combineSelectionCoverage('add', b, a))
        expect(combineSelectionCoverage('intersect', a, b)).toBe(combineSelectionCoverage('intersect', b, a))
      }
    }
    const triples = [[0, 64, 255], [10, 200, 130], [255, 255, 0]] as const
    for (const [a, b, c] of triples) {
      const addLeft = combineSelectionCoverage('add', combineSelectionCoverage('add', a, b), c)
      const addRight = combineSelectionCoverage('add', a, combineSelectionCoverage('add', b, c))
      expect(addLeft).toBe(addRight)
      const intersectLeft = combineSelectionCoverage('intersect', combineSelectionCoverage('intersect', a, b), c)
      const intersectRight = combineSelectionCoverage('intersect', a, combineSelectionCoverage('intersect', b, c))
      expect(intersectLeft).toBe(intersectRight)
    }
    // subtract/replace 顺序相关（契约明确，不做交换律断言）。
    expect(combineSelectionCoverage('subtract', 200, 100)).toBe(122)
    expect(combineSelectionCoverage('subtract', 100, 200)).toBe(22)
  })

  it('hits subtract boundaries exactly', () => {
    expect(combineSelectionCoverage('subtract', 255, 255)).toBe(0)
    expect(combineSelectionCoverage('subtract', 255, 0)).toBe(255)
    expect(combineSelectionCoverage('subtract', 0, 255)).toBe(0)
    expect(combineSelectionCoverage('subtract', 137, 0)).toBe(137)
    expect(combineSelectionCoverage('subtract', 137, 255)).toBe(0)
  })

  it('normalizes non-integer operands before combining', () => {
    expect(combineSelectionCoverage('add', 127.5, 1.4)).toBe(128)
    expect(combineSelectionCoverage('intersect', 127.5, 300)).toBe(128)
    // 200.2→200、99.6→100：与整数 golden 同一结果。
    expect(combineSelectionCoverage('subtract', 200.2, 99.6)).toBe(122)
  })
})

describe('selection raster contract', () => {
  it('creates zero-filled rasters and normalizes provided coverage', () => {
    const empty = createSelectionRaster(2, 2)
    expect([...empty.coverage]).toEqual([0, 0, 0, 0])
    const normalized = createSelectionRaster(2, 2, [0, 127.5, 300, -1])
    expect([...normalized.coverage]).toEqual([0, 128, 255, 0])
  })

  it('rejects mismatched buffer lengths and invalid dimensions', () => {
    expect(() => createSelectionRaster(2, 2, [1, 2, 3])).toThrowError(/does not match/)
    expect(() => createSelectionRaster(0, 2)).toThrowError(/positive integer/)
    expect(() => createSelectionRaster(2, -1)).toThrowError(/positive integer/)
  })

  it('rejects boolean operations across different dimensions instead of resizing silently', () => {
    const left = createSelectionRaster(2, 2)
    const right = createSelectionRaster(2, 3)
    expect(() => combineSelectionRasters('add', left, right)).toThrowError(/identical dimensions/)
  })

  it('does not mutate its inputs', () => {
    const left = createSelectionRaster(2, 1, [10, 200])
    const right = createSelectionRaster(2, 1, [20, 100])
    combineSelectionRasters('add', left, right)
    expect([...left.coverage]).toEqual([10, 200])
    expect([...right.coverage]).toEqual([20, 100])
  })

  it('maps selection operations onto the Rust mask-combine names', () => {
    expect(selectionOperationToMaskCombine('replace')).toBe('replace')
    expect(selectionOperationToMaskCombine('add')).toBe('union')
    expect(selectionOperationToMaskCombine('intersect')).toBe('intersect')
    expect(selectionOperationToMaskCombine('subtract')).toBe('subtract')
  })
})
