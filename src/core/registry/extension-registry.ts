import type { Unregister } from '../services/index.js'

export interface ExtensionContribution {
  id: string
}

export class ExtensionRegistry<T extends ExtensionContribution> {
  private readonly contributions = new Map<string, T>()

  constructor(private readonly kind: string) {}

  register(contribution: T): Unregister {
    if (this.contributions.has(contribution.id)) {
      throw new Error(`Duplicate ${this.kind} id: ${contribution.id}`)
    }

    this.contributions.set(contribution.id, contribution)
    let registered = true

    return () => {
      if (!registered) return
      registered = false
      this.contributions.delete(contribution.id)
    }
  }

  get(id: string): T | undefined {
    return this.contributions.get(id)
  }

  list(): readonly T[] {
    return Object.freeze([...this.contributions.values()])
  }

  clear(): void {
    this.contributions.clear()
  }
}
