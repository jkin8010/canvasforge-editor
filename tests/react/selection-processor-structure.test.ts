import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * SEL-WASM-01 结构断言（防回退）。
 *
 * 这些断言直接读生产源码：只要有人把生产计算路径改回冻结契约的纯 TS naive 实现
 * （`combineSelectionRasters` / `applySelectionRefinement`），或者删掉 processor 接线，
 * 就会**先于运行时**红掉。
 */

const selectionSource = (name: string): string =>
  readFileSync(new URL(`../../src/react/selection/${name}`, import.meta.url), 'utf8')
const processorSource = (name: string): string =>
  readFileSync(new URL(`../../src/processor/${name}`, import.meta.url), 'utf8')
const experimentSource = (path: string): string =>
  readFileSync(new URL(`../../experiments/rust-wasm-image-processor/${path}`, import.meta.url), 'utf8')

const PRODUCTION_SELECTION_FILES = [
  'selection-draft-reducer.ts',
  'selection-draft-compute.ts',
  'use-selection-draft.ts',
] as const

const FROZEN_NAIVE_FUNCTIONS = [
  'combineSelectionRasters',
  'applySelectionRefinement',
  'normalizeSelectionRefinement',
] as const

describe('selection production path must go through the processor (SEL-WASM-01)', () => {
  it('never calls the frozen TS naive implementation from production draft modules', () => {
    for (const file of PRODUCTION_SELECTION_FILES) {
      const source = selectionSource(file)
      for (const fn of FROZEN_NAIVE_FUNCTIONS) {
        expect(source, `${file} must not call ${fn}() on the production path`).not.toMatch(
          new RegExp(`\\b${fn}\\s*\\(`),
        )
      }
      // 也不能把冻结契约的算法模块拉进生产运行时依赖（类型/常量除外）。
      expect(source, `${file} must not runtime-import selection-coverage.js`).not.toMatch(
        /from '[^']*selection-coverage\.js'/,
      )
    }
  })

  it('compute pipeline routes combine and refine through the processor API', () => {
    const source = selectionSource('selection-draft-compute.ts')
    expect(source).toMatch(/processor\.combineSelection\s*\(/)
    expect(source).toMatch(/processor\.refineSelection\s*\(/)
    expect(source).toMatch(/selection-combine|combineSelection/)
    expect(source).toMatch(/selection-refine|refineSelection/)
  })

  it('reducer defers computation to the async token protocol instead of computing inline', () => {
    const source = selectionSource('selection-draft-reducer.ts')
    expect(source).toMatch(/computeToken/)
    expect(source).toMatch(/pending/)
    expect(source).toMatch(/'computed'/)
    expect(source).not.toMatch(/\bcoverage:\s*(applySelectionRefinement|combineSelectionRasters)/)
  })

  it('hook waits for the in-flight processor result before confirming', () => {
    const source = selectionSource('use-selection-draft.ts')
    expect(source).toMatch(/pendingRef/)
    expect(source).toMatch(/await pending\.promise/)
    expect(source).toMatch(/selectionDraftActions\.computed/)
  })

  it('processor ABI exposes only additive selection kinds (reusing the Rust facade)', () => {
    const types = processorSource('types.ts')
    expect(types).toMatch(/'selection-combine'/)
    expect(types).toMatch(/'selection-refine'/)
    expect(types).toMatch(/SelectionCombineInput/)
    expect(types).toMatch(/SelectionRefineInput/)
    const processor = processorSource('image-processor.ts')
    expect(processor).toMatch(/combineSelection\(input: SelectionCombineInput\)/)
    expect(processor).toMatch(/refineSelection\(input: SelectionRefineInput\)/)
  })

  it('the Rust/WASM loader routes the new kinds to the existing facade exports', () => {
    const loader = experimentSource('src/rust-wasm-loader.ts')
    expect(loader).toMatch(/operation\.kind === 'selection-combine'/)
    expect(loader).toMatch(/this\.instance\.process_mask\(/)
    expect(loader).toMatch(/operation\.kind === 'selection-refine'/)
    expect(loader).toMatch(/this\.instance\.process_image\(/)
  })
})
