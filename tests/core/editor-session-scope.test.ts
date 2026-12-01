import { describe, expect, it, vi } from 'vitest'

import {
  EDITOR_SESSION_ENDED_MESSAGE,
  EditorSessionScope,
  isAbortError,
} from '../../src/core/index.js'

describe('EditorSessionScope', () => {
  it('starts alive so the first render can already commit', () => {
    const scope = new EditorSessionScope('doc-1')

    expect(scope.isAlive).toBe(true)
    expect(scope.scopeId).toBe('doc-1')
    expect(() => scope.assertAlive()).not.toThrow()
  })

  it('rejects writes once the session ended', () => {
    const scope = new EditorSessionScope('doc-1')
    scope.end()

    expect(scope.isAlive).toBe(false)
    let thrown: unknown
    try {
      scope.assertAlive()
    } catch (error) {
      thrown = error
    }
    expect(isAbortError(thrown)).toBe(true)
    expect((thrown as Error).message).toBe(EDITOR_SESSION_ENDED_MESSAGE)
  })

  it('supports a caller-specific message', () => {
    const scope = new EditorSessionScope('doc-1')
    scope.end()

    expect(() => scope.assertAlive('custom')).toThrowError(/custom/)
  })

  it('re-arms on start so a StrictMode remount is not treated as ended', () => {
    const scope = new EditorSessionScope('doc-1')
    scope.end()
    expect(scope.isAlive).toBe(false)

    scope.start()

    expect(scope.isAlive).toBe(true)
    expect(() => scope.assertAlive()).not.toThrow()
  })

  it('is idempotent when ended repeatedly', () => {
    const scope = new EditorSessionScope('doc-1')
    scope.end()
    scope.end()

    expect(scope.isAlive).toBe(false)
  })

  it('cancels only its own scope and never falls back to a global cancel', () => {
    const scope = new EditorSessionScope('doc-7:main')
    const canceller = {
      cancelScope: vi.fn(),
      // 记录型 double：如果实现改用 cancelPending，下面的断言会失败
      cancelPending: vi.fn(),
    }

    scope.cancelInFlight(canceller, 'Document changed')

    expect(canceller.cancelScope).toHaveBeenCalledExactlyOnceWith('doc-7:main', 'Document changed')
    expect(canceller.cancelPending).not.toHaveBeenCalled()
  })

  it('tolerates a missing processor', () => {
    const scope = new EditorSessionScope('doc-1')

    expect(() => scope.cancelInFlight(null, 'x')).not.toThrow()
    expect(() => scope.cancelInFlight(undefined, 'x')).not.toThrow()
  })
})
