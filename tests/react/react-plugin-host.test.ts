import { describe, expect, it, vi } from 'vitest'

import { ReactPluginHost } from '../../src/react/plugins/react-plugin-host.js'
import type {
  PanelDefinition,
  ReactEditorPlugin,
  ReactPluginSetupContext,
} from '../../src/react/index.js'

const panelComponent = () => null

function panel(id: string): PanelDefinition {
  return {
    id,
    title: id,
    component: panelComponent,
    defaultDock: 'right-top',
  }
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: (() => void) | undefined
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise
  })
  return {
    promise,
    resolve: () => resolve?.(),
  }
}

async function withTimeout<T>(promise: Promise<T>): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => {
          reject(new Error('Timed out waiting for plugin lifecycle'))
        }, 250)
      }),
    ])
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

describe('ReactPluginHost', () => {
  it('rolls back a failed plugin, reports it, and starts later plugins', async () => {
    const onDiagnostic = vi.fn()
    const cleanupOrder: string[] = []
    const setupFailure = new Error('setup failed')
    const successful: ReactEditorPlugin = {
      id: 'successful',
      version: '1.0.0',
      setup: ({ registerToolPresentation }) => {
        registerToolPresentation({
          toolId: 'successful',
          label: 'Successful',
          icon: () => null,
        })
        return () => {
          cleanupOrder.push('successful')
        }
      },
    }
    const failing: ReactEditorPlugin = {
      id: 'failing',
      version: '1.0.0',
      setup: ({ registerPanel }) => {
        registerPanel(panel('failed'))
        throw setupFailure
      },
    }
    const independent: ReactEditorPlugin = {
      id: 'independent',
      version: '1.0.0',
      setup: ({ registerPanel }) => {
        registerPanel(panel('independent'))
        return () => {
          cleanupOrder.push('independent')
        }
      },
    }
    const host = new ReactPluginHost(onDiagnostic)

    await host.start([successful, failing, independent])

    expect(host.panels.getSnapshot().map(({ id }) => id)).toEqual([
      'independent',
    ])
    expect(host.tools.getSnapshot().map(({ toolId }) => toolId)).toEqual([
      'successful',
    ])
    expect(onDiagnostic).toHaveBeenCalledWith({
      category: 'plugin',
      code: 'plugin-setup-failed',
      message: 'React plugin setup failed: failing',
      cause: setupFailure,
    })

    await host.stop()
    expect(cleanupOrder).toEqual(['independent', 'successful'])
    expect(host.panels.getSnapshot()).toEqual([])
    expect(host.tools.getSnapshot()).toEqual([])
  })

  it('runs plugin cleanups and their registrations in reverse start order', async () => {
    const events: string[] = []
    const host = new ReactPluginHost(vi.fn())
    host.panels.subscribe(() => {
      const panelIds = host.panels.getSnapshot().map(({ id }) => id)
      events.push(`panels:${panelIds.join(',')}`)
    })
    const first: ReactEditorPlugin = {
      id: 'first',
      version: '1.0.0',
      setup: ({ registerPanel }) => {
        registerPanel(panel('first'))
        return () => {
          events.push('cleanup:first')
        }
      },
    }
    const second: ReactEditorPlugin = {
      id: 'second',
      version: '1.0.0',
      setup: ({ registerPanel }) => {
        registerPanel(panel('second-a'))
        registerPanel(panel('second-b'))
        return () => {
          events.push('cleanup:second')
        }
      },
    }

    await host.start([first, second])
    events.length = 0
    await host.stop()

    expect(events).toEqual([
      'cleanup:second',
      'panels:first,second-a',
      'panels:first',
      'cleanup:first',
      'panels:',
    ])
  })

  it('reports duplicate plugin ids and skips the later plugin', async () => {
    const onDiagnostic = vi.fn()
    const laterSetup = vi.fn()
    const host = new ReactPluginHost(onDiagnostic)
    const first: ReactEditorPlugin = {
      id: 'duplicate',
      version: '1.0.0',
      setup: ({ registerPanel }) => {
        registerPanel(panel('first'))
      },
    }
    const later: ReactEditorPlugin = {
      id: 'duplicate',
      version: '2.0.0',
      setup: laterSetup,
    }

    await host.start([first, later])

    expect(laterSetup).not.toHaveBeenCalled()
    expect(host.panels.getSnapshot().map(({ id }) => id)).toEqual(['first'])
    expect(onDiagnostic).toHaveBeenCalledWith({
      category: 'plugin',
      code: 'duplicate-react-plugin',
      message: 'Duplicate React plugin id: duplicate',
    })
  })

  it('shares one reverse cleanup flow across concurrent stop calls', async () => {
    const cleanupStarted = deferred()
    const releaseCleanup = deferred()
    const cleanup = vi.fn(async () => {
      cleanupStarted.resolve()
      await releaseCleanup.promise
    })
    const host = new ReactPluginHost(vi.fn())
    await host.start([{
      id: 'slow',
      version: '1.0.0',
      setup: ({ registerPanel }) => {
        registerPanel(panel('slow'))
        return cleanup
      },
    }])

    const firstStop = host.stop()
    const secondStop = host.stop()
    expect(secondStop).toBe(firstStop)
    await cleanupStarted.promise
    let secondStopSettled = false
    void secondStop.then(() => {
      secondStopSettled = true
    })
    await Promise.resolve()

    expect(secondStopSettled).toBe(false)
    expect(host.panels.getSnapshot().map(({ id }) => id)).toEqual(['slow'])

    releaseCleanup.resolve()
    await Promise.all([firstStop, secondStop])
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(host.panels.getSnapshot()).toEqual([])
  })

  it('waits for an active stop before starting a new plugin round', async () => {
    const cleanupStarted = deferred()
    const releaseCleanup = deferred()
    const newSetup = vi.fn(({ registerPanel }: ReactPluginSetupContext) => {
      registerPanel(panel('new'))
    })
    const host = new ReactPluginHost(vi.fn())
    await host.start([{
      id: 'old',
      version: '1.0.0',
      setup: ({ registerPanel }) => {
        registerPanel(panel('old'))
        return async () => {
          cleanupStarted.resolve()
          await releaseCleanup.promise
        }
      },
    }])

    const stopping = host.stop()
    const restarting = host.start([{
      id: 'new',
      version: '1.0.0',
      setup: newSetup,
    }])
    await cleanupStarted.promise
    let restartSettled = false
    void restarting.then(() => {
      restartSettled = true
    })
    await Promise.resolve()

    expect(restartSettled).toBe(false)
    expect(newSetup).not.toHaveBeenCalled()

    releaseCleanup.resolve()
    await stopping
    await restarting
    expect(newSetup).toHaveBeenCalledTimes(1)
    expect(host.panels.getSnapshot().map(({ id }) => id)).toEqual(['new'])

    await host.stop()
  })

  it('quickly rejects start reentry throughout asynchronous cleanup', async () => {
    const lifecycleError = vi.fn()
    const host = new ReactPluginHost(vi.fn())
    await host.start([{
      id: 'reentrant-start',
      version: '1.0.0',
      setup: ({ registerPanel }) => {
        registerPanel(panel('old'))
        return async () => {
          try {
            await withTimeout(host.start([]))
          } catch (error) {
            lifecycleError(error)
          }
        }
      },
    }])

    await withTimeout(host.stop())

    expect(lifecycleError).toHaveBeenCalledWith(expect.objectContaining({
      message: 'React plugin host lifecycle is unavailable during cleanup',
    }))
    expect(host.panels.getSnapshot()).toEqual([])

    await host.start([{
      id: 'after-start-reentry',
      version: '1.0.0',
      setup: ({ registerPanel }) => {
        registerPanel(panel('after'))
      },
    }])
    expect(host.panels.getSnapshot().map(({ id }) => id)).toEqual(['after'])
    await host.stop()
  })

  it('quickly rejects stop reentry throughout asynchronous cleanup', async () => {
    const lifecycleError = vi.fn()
    const host = new ReactPluginHost(vi.fn())
    await host.start([{
      id: 'reentrant-stop',
      version: '1.0.0',
      setup: ({ registerPanel }) => {
        registerPanel(panel('old'))
        return async () => {
          await Promise.resolve()
          try {
            await withTimeout(host.stop())
          } catch (error) {
            lifecycleError(error)
          }
        }
      },
    }])

    await withTimeout(host.stop())

    expect(lifecycleError).toHaveBeenCalledWith(expect.objectContaining({
      message: 'React plugin host lifecycle is unavailable during cleanup',
    }))
    expect(host.panels.getSnapshot()).toEqual([])
  })

  it('restores lifecycle access after cleanup throws', async () => {
    const cleanupFailure = new Error('cleanup failed')
    const host = new ReactPluginHost(vi.fn())
    await host.start([{
      id: 'throwing-cleanup',
      version: '1.0.0',
      setup: () => () => {
        throw cleanupFailure
      },
    }])

    await expect(withTimeout(host.stop())).rejects.toBe(cleanupFailure)

    await host.start([{
      id: 'after-cleanup-failure',
      version: '1.0.0',
      setup: ({ registerPanel }) => {
        registerPanel(panel('after-failure'))
      },
    }])
    expect(host.panels.getSnapshot().map(({ id }) => id)).toEqual([
      'after-failure',
    ])
    await host.stop()
  })
})
