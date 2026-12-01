import {
  mapEditorCommandToPhotoCraft,
  type EditorCommand,
  type PhotoCraftCommandDescriptor,
} from '../../core/commands/photocraft-command-map.js'

export interface PhotoCraftCommandExecutor {
  execute(command: PhotoCraftCommandDescriptor): Promise<void>
}

/**
 * Keeps PhotoCraft command ids and parameter names private to the adapter.
 * The executor is deliberately the only dependency that sees the descriptor.
 */
export class PhotoCraftCommandAdapter {
  constructor(private readonly executor: PhotoCraftCommandExecutor) {}

  async execute(command: EditorCommand): Promise<void> {
    await this.executor.execute(mapEditorCommandToPhotoCraft(command))
  }
}

