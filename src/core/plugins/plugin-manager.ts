import { ServiceRegistry } from '../services/index.js'
import type { ServiceToken, Unregister } from '../services/index.js'
import type {
  CoreEditorPlugin,
  PluginCleanup,
  PluginSetupContext,
} from './types.js'

interface StartedPlugin {
  cleanup?: PluginCleanup
  resources: Unregister[]
}

export class PluginManager {
  private readonly startedPlugins: StartedPlugin[] = []
  private started = false

  constructor(
    private readonly plugins: readonly CoreEditorPlugin[],
    private readonly services: ServiceRegistry = new ServiceRegistry(),
  ) {}

  async start(): Promise<void> {
    if (this.started) return
    const orderedPlugins = this.sortPlugins()

    try {
      for (const plugin of orderedPlugins) {
        const resources: Unregister[] = []
        const context = this.createContext(resources)

        try {
          const cleanup = await plugin.setup(context)
          this.startedPlugins.push({ cleanup: cleanup ?? undefined, resources })
        } catch (error) {
          this.disposeResources(resources)
          throw error
        }
      }
      this.started = true
    } catch (error) {
      await this.stopStartedPlugins()
      throw error
    }
  }

  async stop(): Promise<void> {
    await this.stopStartedPlugins()
    this.started = false
  }

  private createContext(resources: Unregister[]): PluginSetupContext {
    return {
      provideService: <T>(token: ServiceToken<T>, service: T): Unregister => {
        const unregister = this.services.provide(token, service)
        resources.push(unregister)
        return unregister
      },
      getService: <T>(token: ServiceToken<T>): T | undefined => (
        this.services.get(token)
      ),
      requireService: <T>(token: ServiceToken<T>): T => this.services.require(token),
    }
  }

  private sortPlugins(): CoreEditorPlugin[] {
    const pluginsById = new Map<string, CoreEditorPlugin>()
    for (const plugin of this.plugins) {
      if (pluginsById.has(plugin.id)) {
        throw new Error(`Duplicate plugin id: ${plugin.id}`)
      }
      pluginsById.set(plugin.id, plugin)
    }

    const state = new Map<string, 'visiting' | 'visited'>()
    const ordered: CoreEditorPlugin[] = []
    const path: string[] = []

    const visit = (plugin: CoreEditorPlugin): void => {
      const currentState = state.get(plugin.id)
      if (currentState === 'visited') return
      if (currentState === 'visiting') {
        const cycleStart = path.indexOf(plugin.id)
        const cycle = [...path.slice(cycleStart), plugin.id]
        throw new Error(`Plugin dependency cycle: ${cycle.join(' -> ')}`)
      }

      state.set(plugin.id, 'visiting')
      path.push(plugin.id)

      for (const dependency of plugin.requires ?? []) {
        const requiredPlugin = pluginsById.get(dependency.id)
        if (!requiredPlugin) {
          throw new Error(
            `Plugin ${plugin.id} requires missing plugin ${dependency.id}`,
          )
        }
        if (dependency.version && dependency.version !== requiredPlugin.version) {
          throw new Error(
            `Plugin ${plugin.id} requires ${dependency.id}@${dependency.version} but found ${requiredPlugin.version}`,
          )
        }
        visit(requiredPlugin)
      }

      path.pop()
      state.set(plugin.id, 'visited')
      ordered.push(plugin)
    }

    for (const plugin of this.plugins) visit(plugin)
    return ordered
  }

  private async stopStartedPlugins(): Promise<void> {
    let firstError: unknown
    while (this.startedPlugins.length > 0) {
      const startedPlugin = this.startedPlugins.pop()
      if (!startedPlugin) continue

      try {
        await startedPlugin.cleanup?.()
      } catch (error) {
        firstError ??= error
      } finally {
        this.disposeResources(startedPlugin.resources)
      }
    }

    if (firstError !== undefined) throw firstError
  }

  private disposeResources(resources: Unregister[]): void {
    for (const unregister of resources.reverse()) unregister()
  }
}
