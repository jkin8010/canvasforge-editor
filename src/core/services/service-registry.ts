import type { ServiceToken, Unregister } from './service-token.js'

export class ServiceRegistry {
  private readonly services = new Map<ServiceToken<unknown>, unknown>()

  provide<T>(token: ServiceToken<T>, service: T): Unregister {
    if (this.services.has(token)) {
      throw new Error(`Service already provided: ${token.id}`)
    }

    this.services.set(token, service)
    let registered = true

    return () => {
      if (!registered) return
      registered = false
      this.services.delete(token)
    }
  }

  get<T>(token: ServiceToken<T>): T | undefined {
    return this.services.get(token) as T | undefined
  }

  require<T>(token: ServiceToken<T>): T {
    const service = this.get(token)
    if (service === undefined) {
      throw new Error(`Service not provided: ${token.id}`)
    }
    return service
  }

  clear(): void {
    this.services.clear()
  }
}
