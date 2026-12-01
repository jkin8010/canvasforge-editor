import type { EditorEngine } from './contract.js'

export interface EngineFactory {
  create(): EditorEngine
}

export function createEngineFactory(create: () => EditorEngine): EngineFactory {
  return Object.freeze({ create })
}
