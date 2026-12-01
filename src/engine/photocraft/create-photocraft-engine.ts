import type { EngineFactory } from '../engine-factory.js'
import { createEngineFactory } from '../engine-factory.js'
import { PhotoCraftEngine } from './photocraft-engine.js'
import type { PhotoCraftEngineOptions } from './photocraft-types.js'

export function createPhotoCraftEngine(options: PhotoCraftEngineOptions): EngineFactory {
  return createEngineFactory(() => new PhotoCraftEngine(options))
}

