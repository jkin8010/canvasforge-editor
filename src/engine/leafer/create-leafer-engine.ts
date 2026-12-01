import type { EngineFactory } from '../engine-factory.js'
import { createEngineFactory } from '../engine-factory.js'
import { createBrowserLeaferCanvasBridge } from './leafer-canvas-bridge.js'
import { LeaferEngine } from './leafer-engine.js'

export function createLeaferEngine(): EngineFactory {
  return createEngineFactory(() => new LeaferEngine({
    createBridge: createBrowserLeaferCanvasBridge,
  }))
}

