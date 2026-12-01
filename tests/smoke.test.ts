import { describe, expect, it } from 'vitest'
import { EDITOR_CONTRACT_VERSION } from '../src/index.js'

describe('@jkin8010/canvasforge-editor', () => {
  it('exports its contract version', () => {
    // 1.1.0 adds `resizeModeChanged` and the optional `setResizeMode()` member.
    expect(EDITOR_CONTRACT_VERSION).toBe('1.1.0')
  })
})
