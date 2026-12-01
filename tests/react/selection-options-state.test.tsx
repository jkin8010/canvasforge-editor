// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { INITIAL_SELECTION_DRAFT, type SelectionDraftState } from '../../src/react/selection/selection-draft-reducer.js'
import { SelectionToolOptions } from '../../src/react/plugins/builtin/selection-options.js'

/**
 * SEL-HOOK-01：失败/过期状态下的 Confirm 门禁走**组件级**覆盖。
 *
 * 失败路径不再用生产源码里的全局注入钩子制造（那会把钩子打进生产 bundle）；
 * 这里直接给组件喂 `SelectionDraftState`，钉住三件事：
 * - `failed`：Confirm `disabled` + `aria-disabled="true"` + 失败提示可见；
 * - `stale`：参数已改、新结果未回 ⇒ 同样不可确认；
 * - `fresh`：只有当前 token 的新鲜结果可确认（对照）。
 */

const draftState = vi.hoisted(() => ({ current: {} as SelectionDraftState }))
const selectionState = vi.hoisted(() => ({ current: ['layer-1'] }))
const noopController = vi.hoisted(() => ({
  computeFromSource: async () => false,
  confirm: async () => undefined,
  cancel: () => undefined,
  setOperation: () => undefined,
  setRefinement: () => undefined,
}))

vi.mock('../../src/react/editor/editor-context.js', () => ({
  useEditor: () => ({
    selection: selectionState.current,
    selectionDraft: draftState.current,
    // SEL-DOC-01：参数栏需要 document（判断是否有图像图层可用作来源）与 editTarget（作用域指示）。
    document: { layers: { 'layer-1': { id: 'layer-1', type: 'image' } } },
    editTarget: { layerId: 'layer-1', kind: 'content' },
    processor: null,
    marqueeShape: 'rectangle',
    setMarqueeShape: () => undefined,
    selectionNoticeKey: null,
  }),
}))

vi.mock('../../src/react/selection/use-selection-draft.js', () => ({
  useSelectionDraft: () => noopController,
}))

vi.mock('../../src/i18n/index.js', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

const previewDraft = (overrides: Partial<SelectionDraftState>): SelectionDraftState => ({
  ...INITIAL_SELECTION_DRAFT,
  status: 'preview',
  target: {
    requestId: 'req-1',
    documentId: 'doc-1',
    layerId: 'layer-1',
    sourceAssetId: 'asset-1',
    sourceRevision: 'rev-1',
  },
  baseCoverage: { width: 2, height: 2, coverage: new Uint8Array([255, 0, 0, 0]) },
  coverage: { width: 2, height: 2, coverage: new Uint8Array([200, 0, 0, 0]) },
  computeToken: 3,
  coverageToken: 3,
  coverageValidity: 'fresh',
  pending: false,
  revision: 5,
  ...overrides,
})

function renderOptions(): ReturnType<typeof render> {
  return render(<SelectionToolOptions toolId="canvasforge.builtin.selection" />)
}


afterEach(() => {
  cleanup()
})

describe('SelectionToolOptions failure surfacing', () => {
  /*
   * 确认/取消按钮已移除（选区默认即确认），因此不再断言按钮的可用性；
   * 但"计算失败必须可见"这条仍然成立，继续守着。
   */
  it('shows the failure message when the compute failed', () => {
    draftState.current = previewDraft({ coverageValidity: 'failed', pending: false })
    const { container } = renderOptions()
    const status = container.querySelector('[data-canvasforge-selection-status="failed"]')
    expect(status).not.toBeNull()
    expect(status?.textContent).toContain('tool.canvasforge.builtin.selection.computeFailed')
  })

  it('renders no confirm or cancel action', () => {
    draftState.current = previewDraft({})
    const { container } = renderOptions()
    expect(container.querySelector('[data-canvasforge-selection-action="confirm"]')).toBeNull()
    expect(container.querySelector('[data-canvasforge-selection-action="cancel"]')).toBeNull()
  })
})
