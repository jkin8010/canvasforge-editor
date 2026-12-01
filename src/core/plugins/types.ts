import type { ServiceToken, Unregister } from '../services/index.js'

export interface PluginDependency {
  id: string
  version?: string
}

export type PluginCleanup = () => void | Promise<void>

export interface PluginSetupContext {
  provideService<T>(token: ServiceToken<T>, service: T): Unregister
  getService<T>(token: ServiceToken<T>): T | undefined
  requireService<T>(token: ServiceToken<T>): T
}

export interface CoreEditorPlugin {
  id: string
  version: string
  requires?: readonly PluginDependency[]
  setup(
    context: PluginSetupContext,
  ): void | PluginCleanup | Promise<void | PluginCleanup>
}
