import { beforeEach, describe, expect, it } from 'vitest'

import {
  __resetMagicBrushForTests,
  consumeMagicBrushAction,
  getMagicBrushConfig,
  requestMagicBrushAction,
  setMagicBrushRuntime,
  updateMagicBrush,
} from '../../src/react/plugins/builtin/magic-brush-state.js'

const HOST = 'test-host'

describe('magic brush state', () => {
  beforeEach(() => __resetMagicBrushForTests(HOST))

  it('starts with 保留 selected and a usable radius', () => {
    const config = getMagicBrushConfig(HOST)
    expect(config.kind).toBe('foreground')
    expect(config.radius).toBe(32)
  })

  it('applies partial updates without dropping other fields', () => {
    updateMagicBrush(HOST, { kind: 'background' })
    expect(getMagicBrushConfig(HOST).kind).toBe('background')
    expect(getMagicBrushConfig(HOST).radius).toBe(32)
  })

  it('hands an action over exactly once', () => {
    requestMagicBrushAction(HOST, 'confirm')
    expect(consumeMagicBrushAction(HOST)).toBe('confirm')
    // 第二次取到空：动作被重复执行会让一次确认变成两次提交。
    expect(consumeMagicBrushAction(HOST)).toBeNull()
  })

  it('keeps runtime state separate from config', () => {
    setMagicBrushRuntime(HOST, { solving: true, hasPreview: false, error: null, unavailable: false })
    const config = getMagicBrushConfig(HOST)
    expect(config.runtime.solving).toBe(true)
    expect(config.radius).toBe(32)
  })
})

describe('magic brush enabled flag', () => {
  beforeEach(() => __resetMagicBrushForTests(HOST))

  it('starts disabled so another tool cannot paint', () => {
    expect(getMagicBrushConfig(HOST).enabled).toBe(false)
  })

  it('can be turned on and off', () => {
    updateMagicBrush(HOST, { enabled: true, tool: 'edge' })
    expect(getMagicBrushConfig(HOST).enabled).toBe(true)
    updateMagicBrush(HOST, { enabled: false })
    expect(getMagicBrushConfig(HOST).enabled).toBe(false)
  })
})
