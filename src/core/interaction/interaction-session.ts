import type { DocumentPatch } from '../../engine/types.js'

export type InteractionMode = 'move' | 'resize' | 'rotate' | 'skew' | 'workflow'

export interface InteractionSession {
  id: string
  label: string
  mode?: InteractionMode
  nodeIds: readonly string[]
  startedAt: number
  latestPatches: readonly DocumentPatch[]
}

export interface BeginInteractionSessionOptions {
  id: string
  label: string
  mode?: InteractionMode
  nodeIds?: readonly string[]
  startedAt?: number
}

/**
 * Runtime-only lifecycle for an editor gesture. It deliberately does not own
 * the document or History; CommandManager remains the persistence boundary.
 */
export class InteractionSessionStore {
  private activeSession: InteractionSession | null = null

  begin(options: BeginInteractionSessionOptions): InteractionSession {
    if (this.activeSession) throw new Error('An interaction session is already active')
    this.activeSession = {
      id: options.id,
      label: options.label,
      mode: options.mode,
      nodeIds: [...(options.nodeIds ?? [])],
      startedAt: options.startedAt ?? Date.now(),
      latestPatches: [],
    }
    return this.activeSession
  }

  update(patches: readonly DocumentPatch[]): InteractionSession {
    if (!this.activeSession) throw new Error('No interaction session is active')
    this.activeSession = {
      ...this.activeSession,
      latestPatches: patches.map((patch) => structuredClone(patch)),
    }
    return this.activeSession
  }

  commit(): InteractionSession | undefined {
    const committed = this.activeSession
    this.activeSession = null
    return committed ?? undefined
  }

  cancel(): InteractionSession | undefined {
    const cancelled = this.activeSession
    this.activeSession = null
    return cancelled ?? undefined
  }

  get current(): InteractionSession | null {
    return this.activeSession
  }
}
