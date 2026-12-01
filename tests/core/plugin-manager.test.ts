import { describe, expect, it } from 'vitest'
import {
  PluginManager,
  ServiceRegistry,
  createServiceToken,
  type CoreEditorPlugin,
} from '../../src/core/index.js'

interface Repository {
  readonly name: string
}

const RepositoryToken = createServiceToken<Repository>('document.repository')

describe('PluginManager', () => {
  it('starts dependencies first and stops in reverse order', async () => {
    const calls: string[] = []
    const persistence: CoreEditorPlugin = {
      id: 'host.persistence',
      version: '1.0.0',
      setup(context) {
        calls.push('setup:persistence')
        context.provideService(RepositoryToken, { name: 'host' })
        return () => {
          calls.push('cleanup:persistence')
        }
      },
    }
    const consumer: CoreEditorPlugin = {
      id: 'document.consumer',
      version: '1.0.0',
      requires: [{ id: 'host.persistence', version: '1.0.0' }],
      setup(context) {
        calls.push(`setup:consumer:${context.requireService(RepositoryToken).name}`)
        return () => {
          calls.push('cleanup:consumer')
        }
      },
    }

    const manager = new PluginManager([consumer, persistence])
    await manager.start()
    await manager.stop()

    expect(calls).toEqual([
      'setup:persistence',
      'setup:consumer:host',
      'cleanup:consumer',
      'cleanup:persistence',
    ])
  })

  it('rejects missing dependencies', async () => {
    const manager = new PluginManager([{
      id: 'consumer',
      version: '1.0.0',
      requires: [{ id: 'missing' }],
      setup() {},
    }])

    await expect(manager.start()).rejects.toThrow(
      'Plugin consumer requires missing plugin missing',
    )
  })

  it('rejects dependency cycles', async () => {
    const manager = new PluginManager([
      { id: 'a', version: '1.0.0', requires: [{ id: 'b' }], setup() {} },
      { id: 'b', version: '1.0.0', requires: [{ id: 'a' }], setup() {} },
    ])

    await expect(manager.start()).rejects.toThrow('Plugin dependency cycle: a -> b -> a')
  })

  it('rejects an exact dependency version mismatch', async () => {
    const manager = new PluginManager([
      { id: 'base', version: '2.0.0', setup() {} },
      {
        id: 'consumer',
        version: '1.0.0',
        requires: [{ id: 'base', version: '1.0.0' }],
        setup() {},
      },
    ])

    await expect(manager.start()).rejects.toThrow(
      'Plugin consumer requires base@1.0.0 but found 2.0.0',
    )
  })

  it('rolls back started plugins and services when setup fails', async () => {
    const calls: string[] = []
    const services = new ServiceRegistry()
    const manager = new PluginManager([
      {
        id: 'persistence',
        version: '1.0.0',
        setup(context) {
          context.provideService(RepositoryToken, { name: 'host' })
          return () => {
            calls.push('cleanup:persistence')
          }
        },
      },
      {
        id: 'broken',
        version: '1.0.0',
        setup() {
          throw new Error('broken setup')
        },
      },
    ], services)

    await expect(manager.start()).rejects.toThrow('broken setup')
    expect(services.get(RepositoryToken)).toBeUndefined()
    expect(calls).toEqual(['cleanup:persistence'])
  })
})
