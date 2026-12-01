import { defineEngineContractTests } from '../../src/testing/index.js'
import { TestEngine } from '../helpers/test-engine.js'

class ContainerCheckingEngine extends TestEngine {
  override async mount(container: HTMLElement): Promise<void> {
    if (container.dataset.engine !== 'fabric-test') {
      throw new Error('Contract suite did not use the harness container')
    }
    await super.mount(container)
  }
}

defineEngineContractTests('custom-container', {
  factory: { create: () => new ContainerCheckingEngine() },
  createContainer: () => ({
    dataset: { engine: 'fabric-test' },
  }) as unknown as HTMLElement,
})
