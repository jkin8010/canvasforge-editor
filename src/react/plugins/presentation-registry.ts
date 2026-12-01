import type { Unregister } from '../../core/index.js'

interface OrderedDefinition {
  order?: number
}

interface RegistrationRecord<T> {
  definition: T
  id: string
  sequence: number
}

export class PresentationRegistry<T extends OrderedDefinition> {
  private readonly registrations = new Map<string, RegistrationRecord<T>>()
  private readonly listeners = new Set<() => void>()
  private sequence = 0
  private snapshot: readonly T[] | undefined

  constructor(
    private readonly kind: string,
    private readonly getId: (definition: T) => string,
  ) {}

  register(definition: T): Unregister {
    const id = this.getId(definition)
    if (this.registrations.has(id)) {
      throw new Error(`Duplicate ${this.kind} id: ${id}`)
    }

    const record: RegistrationRecord<T> = {
      definition,
      id,
      sequence: this.sequence++,
    }
    this.registrations.set(id, record)
    this.emitChange()

    let registered = true
    return () => {
      if (!registered) return
      registered = false
      if (this.registrations.get(id) !== record) return
      this.registrations.delete(id)
      this.emitChange()
    }
  }

  get(id: string): T | undefined {
    return this.registrations.get(id)?.definition
  }

  getSnapshot(): readonly T[] {
    if (this.snapshot) return this.snapshot

    const records = [...this.registrations.values()]
    records.sort((left, right) => {
      const orderDifference = (
        (left.definition.order ?? 0) - (right.definition.order ?? 0)
      )
      if (orderDifference !== 0) return orderDifference
      if (left.sequence !== right.sequence) return left.sequence - right.sequence
      if (left.id < right.id) return -1
      if (left.id > right.id) return 1
      return 0
    })
    this.snapshot = Object.freeze(records.map(({ definition }) => definition))
    return this.snapshot
  }

  subscribe(listener: () => void): Unregister {
    this.listeners.add(listener)
    let subscribed = true
    return () => {
      if (!subscribed) return
      subscribed = false
      this.listeners.delete(listener)
    }
  }

  clear(): void {
    if (this.registrations.size === 0) return
    this.registrations.clear()
    this.emitChange()
  }

  private emitChange(): void {
    this.snapshot = undefined
    for (const listener of this.listeners) listener()
  }
}
