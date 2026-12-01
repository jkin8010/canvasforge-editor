import { defineEngineContractTests } from '../../src/testing/index.js'
import { createTestEngineFactory } from '../helpers/test-engine.js'

defineEngineContractTests('test engine', createTestEngineFactory())
