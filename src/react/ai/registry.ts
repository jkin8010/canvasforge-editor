import type { AiCutoutProvider } from './provider.js'

/** E3-AI-01：Provider 注册表契约（可替换实现，便于单测）。 */
export interface AiCutoutRegistryLike {
  readonly revision: number
  get(id: string): AiCutoutProvider | undefined
  getSelected(): AiCutoutProvider | undefined
  isRegistered(id: string): boolean
  list(): readonly AiCutoutProvider[]
  select(id: string): boolean
  subscribe(listener: () => void): () => void
}

/**
 * 多 Provider 注册/注销/选择。注册表每次变更推进 `revision`；
 * Job service 据此让在途 job 过期（Provider 被替换/注销后结果不得提交）。
 */
export class AiCutoutRegistry implements AiCutoutRegistryLike {
  private readonly providers = new Map<string, AiCutoutProvider>()
  private selectedId: string | undefined
  private readonly listeners = new Set<() => void>()
  private currentRevision = 0

  get revision(): number {
    return this.currentRevision
  }

  register(provider: AiCutoutProvider): () => void {
    if (!provider.id) throw new Error('AI cutout provider id must not be empty')
    this.providers.set(provider.id, provider)
    if (!this.selectedId || !this.providers.has(this.selectedId)) this.selectedId = provider.id
    this.bump()
    return () => this.unregister(provider.id)
  }

  unregister(id: string): void {
    if (!this.providers.delete(id)) return
    if (this.selectedId === id) this.selectedId = undefined
    this.bump()
  }

  select(id: string): boolean {
    if (!this.providers.has(id)) return false
    if (this.selectedId === id) return true
    this.selectedId = id
    this.bump()
    return true
  }

  get(id: string): AiCutoutProvider | undefined {
    return this.providers.get(id)
  }

  getSelected(): AiCutoutProvider | undefined {
    return this.selectedId ? this.providers.get(this.selectedId) : undefined
  }

  list(): readonly AiCutoutProvider[] {
    return [...this.providers.values()]
  }

  isRegistered(id: string): boolean {
    return this.providers.has(id)
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private bump(): void {
    this.currentRevision += 1
    for (const listener of [...this.listeners]) listener()
  }
}

/** Playground/宿主默认注册表（Mask Editor UI 从这里读取 Provider）。 */
export const aiCutoutRegistry = new AiCutoutRegistry()
