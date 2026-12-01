import { serializeProjectManifest, type ProjectManifest } from './project-format.js'

export interface ProjectWriter {
  write(manifest: Pick<ProjectManifest, 'document' | 'preview' | 'agentProvenance'>): Promise<Blob>
}

export function createProjectWriter(): ProjectWriter {
  return {
    async write(manifest) {
      return new Blob([serializeProjectManifest(manifest)], {
        type: 'application/canvasforge-project+json',
      })
    },
  }
}

