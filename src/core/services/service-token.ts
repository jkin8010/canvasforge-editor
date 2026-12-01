declare const serviceType: unique symbol

export interface ServiceToken<T> {
  readonly id: string
  readonly [serviceType]?: T
}

export type Unregister = () => void

export function createServiceToken<T>(id: string): ServiceToken<T> {
  if (id.trim().length === 0) {
    throw new Error('Service token id must not be empty')
  }

  return Object.freeze({ id }) as ServiceToken<T>
}
