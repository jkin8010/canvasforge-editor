import type { EditorDocument } from '../document/index.js'

export const PROJECT_FORMAT = 'canvasforge-project' as const
export const PROJECT_VERSION = 1 as const

export interface ProjectManifest {
  format: typeof PROJECT_FORMAT
  version: typeof PROJECT_VERSION
  document: EditorDocument
  preview?: {
    assetId?: string
    width?: number
    height?: number
  }
  agentProvenance?: readonly Record<string, unknown>[]
}

export function serializeProjectManifest(manifest: Pick<ProjectManifest, 'document' | 'preview' | 'agentProvenance'>): string {
  return JSON.stringify({
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    document: manifest.document,
    ...(manifest.preview ? { preview: manifest.preview } : {}),
    ...(manifest.agentProvenance ? { agentProvenance: manifest.agentProvenance } : {}),
  })
}

export function parseProjectManifest(serialized: string): ProjectManifest {
  let value: unknown
  try {
    value = JSON.parse(serialized)
  } catch {
    throw new Error('Invalid project manifest: malformed JSON')
  }
  if (!isRecord(value) || value.format !== PROJECT_FORMAT) {
    throw new Error('Invalid project manifest: unsupported format')
  }
  if (value.version !== PROJECT_VERSION) {
    throw new Error(`Unsupported project version: ${String(value.version)}`)
  }
  if (!isEditorDocument(value.document)) {
    throw new Error('Invalid project manifest: missing document')
  }
  return value as unknown as ProjectManifest
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isEditorDocument(value: unknown): boolean {
  if (!isRecord(value)) return false
  return value.schemaVersion === 1
    && typeof value.id === 'string'
    && isRecord(value.metadata)
    && isRecord(value.canvas)
    && Array.isArray(value.rootLayerIds)
    && isRecord(value.layers)
    && isRecord(value.assets)
    && Array.isArray(value.guides)
}

