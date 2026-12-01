import type { PluginCleanup, Unregister } from '../../core/index.js'
import type { EditorDiagnostic } from '../types.js'
import { ObjectSelectionProviderRegistry } from '../selection/object-selection.js'
import { PresentationRegistry } from './presentation-registry.js'
import type {
  PanelDefinition,
  ReactEditorPlugin,
  ReactPluginSetupContext,
  ToolPresentationDefinition,
} from './types.js'

interface StartedReactPlugin {
  cleanup?: PluginCleanup
  resources: Unregister[]
}

type ReactPluginHostState = 'stopped' | 'started' | 'stopping'

const CLEANUP_LIFECYCLE_ERROR_MESSAGE = (
  'React plugin host lifecycle is unavailable during cleanup'
)

export class ReactPluginHost {
  readonly tools = new PresentationRegistry<ToolPresentationDefinition>(
    'tool presentation',
    (definition) => definition.toolId,
  )

  readonly panels = new PresentationRegistry<PanelDefinition>(
    'panel',
    (definition) => definition.id,
  )

  /** CUT-05：Object Selection Provider 注册表（工作区持有，经 editor context 暴露）。 */
  readonly objectSelection = new ObjectSelectionProviderRegistry()

  private readonly startedPlugins: StartedReactPlugin[] = []
  private state: ReactPluginHostState = 'stopped'
  private stopPromise: Promise<void> | undefined
  private cleanupActive = false

  constructor(
    private readonly onDiagnostic: (diagnostic: EditorDiagnostic) => void,
  ) {}

  async start(plugins: readonly ReactEditorPlugin[]): Promise<void> {
    if (this.cleanupActive) throw new Error(CLEANUP_LIFECYCLE_ERROR_MESSAGE)
    if (this.state === 'stopping') await this.stopPromise
    if (this.state === 'started') return

    const pluginIds = new Set<string>()
    for (const plugin of plugins) {
      if (pluginIds.has(plugin.id)) {
        this.onDiagnostic({
          category: 'plugin',
          code: 'duplicate-react-plugin',
          message: `Duplicate React plugin id: ${plugin.id}`,
        })
        continue
      }
      pluginIds.add(plugin.id)

      const resources: Unregister[] = []
      try {
        const cleanup = plugin.setup(this.createContext(resources))
        this.startedPlugins.push({ cleanup: cleanup ?? undefined, resources })
      } catch (cause) {
        this.disposeResources(resources)
        this.onDiagnostic({
          category: 'plugin',
          code: 'plugin-setup-failed',
          message: `React plugin setup failed: ${plugin.id}`,
          cause,
        })
      }
    }

    this.state = 'started'
  }

  stop(): Promise<void> {
    if (this.cleanupActive) {
      return Promise.reject(new Error(CLEANUP_LIFECYCLE_ERROR_MESSAGE))
    }
    if (this.state === 'stopping') return this.stopPromise!
    if (this.state === 'stopped') return Promise.resolve()

    const stopping = Promise.resolve()
      .then(() => this.stopStartedPlugins())
      .finally(() => {
        this.tools.clear()
        this.panels.clear()
        this.state = 'stopped'
        if (this.stopPromise === stopping) this.stopPromise = undefined
      })
    this.stopPromise = stopping
    this.state = 'stopping'
    return stopping
  }

  private async stopStartedPlugins(): Promise<void> {
    let firstError: unknown
    while (this.startedPlugins.length > 0) {
      const plugin = this.startedPlugins.pop()
      if (!plugin) continue

      try {
        if (plugin.cleanup) {
          this.cleanupActive = true
          try {
            await plugin.cleanup()
          } finally {
            this.cleanupActive = false
          }
        }
      } catch (error) {
        firstError ??= error
      } finally {
        this.disposeResources(plugin.resources)
      }
    }

    if (firstError !== undefined) throw firstError
  }

  private createContext(resources: Unregister[]): ReactPluginSetupContext {
    return {
      registerToolPresentation: (definition) => {
        const unregister = this.tools.register(definition)
        resources.push(unregister)
        return unregister
      },
      registerPanel: (definition) => {
        const unregister = this.panels.register(definition)
        resources.push(unregister)
        return unregister
      },
      registerObjectSelectionProvider: (provider) => {
        const unregister = this.objectSelection.register(provider)
        resources.push(unregister)
        return unregister
      },
    }
  }

  private disposeResources(resources: Unregister[]): void {
    for (let index = resources.length - 1; index >= 0; index -= 1) {
      resources[index]?.()
    }
  }
}
