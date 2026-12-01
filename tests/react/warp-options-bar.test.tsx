// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import React from 'react'

import { createLocalWarpDefinition, type LocalWarpDefinition } from '../../src/core/index.js'
import {
  initialWarpSessionState,
  resetWarpGrid,
  rebuildWarpGrid,
  warpSessionReducer,
  type WarpSessionIdentity,
  type WarpSessionState,
} from '../../src/react/warp/warp-session.js'
import { WarpOptionsBar, clampWarpGridVertices } from '../../src/react/warp/warp-options-bar.js'
import { withI18n } from '../helpers/render-with-i18n.js'

/**
 * WARP-02b 属性栏测试：只验证**受控契约**（何时回调、何时禁用、回调参数），
 * 不验证视觉样式（那由 E2E 覆盖）。文案断言用 `en-US` 固定，避免受运行机 locale 影响。
 */

const IDENTITY: WarpSessionIdentity = {
  documentId: 'doc-1',
  layerId: 'layer-1',
  sourceAssetId: 'asset-1',
  sourceRevision: 'rev-1',
  baseRevision: 'doc-rev-1',
}

function definition(columns = 3, rows = 3): LocalWarpDefinition {
  const controlPoints = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const source = { x: (column / (columns - 1)) * 100, y: (row / (rows - 1)) * 100 }
      controlPoints.push({ id: `grid:${column}:${row}`, column, row, source })
    }
  }
  return createLocalWarpDefinition({
    sourceAssetId: 'asset-1',
    sourceRevision: 'rev-1',
    documentId: 'doc-1',
    layerId: 'layer-1',
    space: 'layer',
    bounds: { x: 0, y: 0, width: 100, height: 100 },
    columns,
    rows,
    controlPoints,
    baseRevision: 'doc-rev-1',
  })
}

/** 进入 editing，草稿默认是恒等网格（所有控制点当前位置 = 源坐标）。 */
function editing(draft: LocalWarpDefinition = definition()): WarpSessionState {
  return warpSessionReducer(initialWarpSessionState, { type: 'begin', identity: IDENTITY, draft })
}

/** 位移左上角控制点，使 `canApplyWarp` 变为 true。 */
function moved(draft = definition()): WarpSessionState {
  return warpSessionReducer(editing(draft), {
    type: 'moveControlPoint',
    pointId: 'grid:0:0',
    position: { x: 12.5, y: -3.25 },
  })
}

interface Handlers {
  onChangeGridSize?: Mock
  onChangeQuality?: Mock
  onMoveSelectedControl?: Mock
  onResetGrid?: Mock
  onApply?: Mock
  onCancel?: Mock
}

function renderBar(
  state: WarpSessionState,
  selectedControlId: string | null = null,
  handlers: Handlers = {},
): HTMLElement {
  const { container } = render(withI18n(React.createElement(WarpOptionsBar, {
    state,
    selectedControlId,
    onChangeGridSize: handlers.onChangeGridSize ?? vi.fn(),
    onChangeQuality: handlers.onChangeQuality ?? vi.fn(),
    onMoveSelectedControl: handlers.onMoveSelectedControl ?? vi.fn(),
    onResetGrid: handlers.onResetGrid ?? vi.fn(),
    onApply: handlers.onApply ?? vi.fn(),
    onCancel: handlers.onCancel ?? vi.fn(),
  })))
  return container.querySelector('[data-canvasforge-region="warp-options"]') as HTMLElement
}

function input(container: HTMLElement, hook: string): HTMLInputElement {
  return container.querySelector(`[${hook}]`) as HTMLInputElement
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('WarpOptionsBar apply gating', () => {
  it('keeps Apply disabled for an identity grid and enables it after a control point moves', () => {
    const identityBar = renderBar(editing())
    const identityApply = input(identityBar, 'data-canvasforge-warp-apply') as unknown as HTMLButtonElement
    expect(identityApply.disabled).toBe(true)
    // 恒等网格要给出"为什么不能应用"的解释，而不是一个死按钮。
    expect(identityBar.querySelector('[data-canvasforge-warp-identity-hint]')).not.toBeNull()
    cleanup()

    const movedBar = renderBar(moved())
    const movedApply = input(movedBar, 'data-canvasforge-warp-apply') as unknown as HTMLButtonElement
    expect(movedApply.disabled).toBe(false)
    expect(movedBar.getAttribute('data-canvasforge-warp-can-apply')).toBe('true')
  })

  it('keeps Apply disabled when the session holds no draft', () => {
    const bar = renderBar(initialWarpSessionState)
    expect((input(bar, 'data-canvasforge-warp-apply') as unknown as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('WarpOptionsBar grid size', () => {
  it('reports a new column count together with the current row count', () => {
    const onChangeGridSize = vi.fn()
    const bar = renderBar(editing(), null, { onChangeGridSize })
    const columns = input(bar, 'data-canvasforge-warp-columns-input')
    fireEvent.change(columns, { target: { value: '5' } })
    fireEvent.blur(columns)
    expect(onChangeGridSize).toHaveBeenCalledTimes(1)
    expect(onChangeGridSize).toHaveBeenCalledWith(5, 3)
  })

  it('reports a new row count together with the current column count', () => {
    const onChangeGridSize = vi.fn()
    const bar = renderBar(editing(), null, { onChangeGridSize })
    const rows = input(bar, 'data-canvasforge-warp-rows-input')
    fireEvent.change(rows, { target: { value: '7' } })
    fireEvent.keyDown(rows, { key: 'Enter' })
    expect(onChangeGridSize).toHaveBeenCalledTimes(1)
    expect(onChangeGridSize).toHaveBeenCalledWith(3, 7)
  })

  it('clamps out-of-range input to 2..64 and ignores non-numeric input', () => {
    expect(clampWarpGridVertices(1, 'columns')).toBe(2)
    expect(clampWarpGridVertices(999, 'rows')).toBe(64)
    expect(clampWarpGridVertices(Number.NaN, 'rows')).toBeUndefined()

    const onChangeGridSize = vi.fn()
    const bar = renderBar(editing(), null, { onChangeGridSize })
    const columns = input(bar, 'data-canvasforge-warp-columns-input')
    fireEvent.change(columns, { target: { value: '500' } })
    fireEvent.blur(columns)
    expect(onChangeGridSize).toHaveBeenCalledWith(64, 3)
  })

  it('does not re-report the unchanged grid size', () => {
    const onChangeGridSize = vi.fn()
    const bar = renderBar(editing(), null, { onChangeGridSize })
    const columns = input(bar, 'data-canvasforge-warp-columns-input')
    // 输入又改回原值：不应触发重建网格（重建会丢掉已拖动的控制点）。
    fireEvent.change(columns, { target: { value: '3' } })
    fireEvent.blur(columns)
    expect(onChangeGridSize).not.toHaveBeenCalled()
  })
})

describe('WarpOptionsBar quality', () => {
  it('reports the preview quality and keeps render quality at high', () => {
    const onChangeQuality = vi.fn()
    const bar = renderBar(editing(), null, { onChangeQuality })
    fireEvent.change(bar.querySelector('[data-canvasforge-warp-quality]') as HTMLSelectElement, { target: { value: 'standard' } })
    expect(onChangeQuality).toHaveBeenCalledWith('standard', 'high')
  })
})

describe('WarpOptionsBar exact coordinates', () => {
  it('moves the selected control point to the typed coordinates', () => {
    const onMoveSelectedControl = vi.fn()
    // 受控契约：每次回调后调用方以新 state 重新渲染，组件再读下一轴。
    const { rerender } = render(withI18n(React.createElement(WarpOptionsBar, {
      state: moved(),
      selectedControlId: 'grid:0:0',
      onChangeGridSize: vi.fn(),
      onChangeQuality: vi.fn(),
      onMoveSelectedControl,
      onResetGrid: vi.fn(),
      onApply: vi.fn(),
      onCancel: vi.fn(),
    })))
    const bar = () => document.querySelector('[data-canvasforge-region="warp-options"]') as HTMLElement

    const x = input(bar(), 'data-canvasforge-warp-control-x')
    expect(x.disabled).toBe(false)
    expect(x.value).toBe('12.5')

    fireEvent.change(x, { target: { value: '40.25' } })
    // 只改 X：Y 保持被选中控制点的当前值。
    expect(onMoveSelectedControl).toHaveBeenLastCalledWith({ x: 40.25, y: -3.25 })

    const next = warpSessionReducer(moved(), {
      type: 'moveControlPoint',
      pointId: 'grid:0:0',
      position: { x: 40.25, y: -3.25 },
    })
    rerender(withI18n(React.createElement(WarpOptionsBar, {
      state: next,
      selectedControlId: 'grid:0:0',
      onChangeGridSize: vi.fn(),
      onChangeQuality: vi.fn(),
      onMoveSelectedControl,
      onResetGrid: vi.fn(),
      onApply: vi.fn(),
      onCancel: vi.fn(),
    })))

    fireEvent.change(input(bar(), 'data-canvasforge-warp-control-y'), { target: { value: '7' } })
    expect(onMoveSelectedControl).toHaveBeenLastCalledWith({ x: 40.25, y: 7 })
    expect(onMoveSelectedControl).toHaveBeenCalledTimes(2)
  })

  it('ignores an empty or non-numeric coordinate instead of emitting NaN', () => {
    const onMoveSelectedControl = vi.fn()
    const bar = renderBar(moved(), 'grid:0:0', { onMoveSelectedControl })
    const x = input(bar, 'data-canvasforge-warp-control-x')
    // 空串必须被拒绝：Number('') === 0，若放行会把控制点甩到 0。
    fireEvent.change(x, { target: { value: '' } })
    fireEvent.change(x, { target: { value: 'abc' } })
    expect(onMoveSelectedControl).not.toHaveBeenCalled()
  })

  it('disables both coordinate inputs when no control point is selected', () => {
    const bar = renderBar(editing(), null)
    expect(input(bar, 'data-canvasforge-warp-control-x').disabled).toBe(true)
    expect(input(bar, 'data-canvasforge-warp-control-y').disabled).toBe(true)
    expect(screen.getByText('No control point selected')).toBeDefined()
  })

  it('disables the coordinate inputs for a control point id that is not in the draft', () => {
    const bar = renderBar(editing(), 'grid:99:99')
    expect(input(bar, 'data-canvasforge-warp-control-x').disabled).toBe(true)
  })
})

describe('WarpOptionsBar actions', () => {
  it('invokes reset, apply and cancel handlers', () => {
    const onResetGrid = vi.fn()
    const onApply = vi.fn()
    const onCancel = vi.fn()
    const bar = renderBar(moved(), 'grid:0:0', { onResetGrid, onApply, onCancel })

    fireEvent.click(input(bar, 'data-canvasforge-warp-reset'))
    fireEvent.click(input(bar, 'data-canvasforge-warp-apply'))
    fireEvent.click(input(bar, 'data-canvasforge-warp-cancel'))

    expect(onResetGrid).toHaveBeenCalledTimes(1)
    expect(onApply).toHaveBeenCalledTimes(1)
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('never calls onApply while the grid is still the identity', () => {
    const onApply = vi.fn()
    const bar = renderBar(editing())
    fireEvent.click(input(bar, 'data-canvasforge-warp-apply'))
    expect(onApply).not.toHaveBeenCalled()
  })

  it('ignores a reset click after the reducer already reset the grid', () => {
    // 契约说明：属性栏只管转发；"重置"后 canApply 立刻回到 false，应用按钮随之禁用。
    const onApply = vi.fn()
    const bar = renderBar(warpSessionReducer(moved(), { type: 'resetGrid' }), null, { onApply })
    expect((input(bar, 'data-canvasforge-warp-apply') as unknown as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('WarpOptionsBar session gating', () => {
  it('disables the whole bar outside the editing session', () => {
    const applying = warpSessionReducer(moved(), { type: 'beginApply' })
    const bar = renderBar(applying, 'grid:0:0')
    expect(bar.getAttribute('data-canvasforge-warp-status')).toBe('applying')
    expect(bar.getAttribute('data-canvasforge-warp-editable')).toBe('false')
    expect(bar.getAttribute('aria-disabled')).toBe('true')
    for (const hook of [
      'data-canvasforge-warp-columns-input',
      'data-canvasforge-warp-rows-input',
      'data-canvasforge-warp-quality',
      'data-canvasforge-warp-reset',
      'data-canvasforge-warp-apply',
      'data-canvasforge-warp-cancel',
    ]) {
      expect(input(bar, hook).disabled, hook).toBe(true)
    }
    expect(screen.getByText('Applying…')).toBeDefined()
  })

  it('keeps the bar disabled for idle and applied sessions', () => {
    for (const state of [initialWarpSessionState, warpSessionReducer(moved(), { type: 'applied' })]) {
      const bar = renderBar(state, null)
      expect(bar.getAttribute('data-canvasforge-warp-editable')).toBe('false')
      cleanup()
    }
  })
})

describe('warp session helper parity', () => {
  it('exposes the grid rebuild helpers the bar forwards to', () => {
    // 防御性断言：属性栏的行列语义（顶点数）必须与 reducer 的重建语义一致。
    const rebuilt = rebuildWarpGrid(definition(), 4, 5)
    expect(rebuilt?.columns).toBe(4)
    expect(rebuilt?.rows).toBe(5)
    expect(rebuilt?.controlPoints).toHaveLength(20)
    const reset = resetWarpGrid(moved().draft!)
    expect(reset.controlPoints.every((point) => point.position.x === point.source.x)).toBe(true)
  })
})