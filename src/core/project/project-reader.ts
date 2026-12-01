import type { EditorDocument } from '../document/index.js'
import { parseProjectManifest, type ProjectManifest } from './project-format.js'

export interface ProjectReader {
  read(input: string | Blob): Promise<ProjectManifest>
}

export function createProjectReader(): ProjectReader {
  return {
    async read(input) {
      const serialized = typeof input === 'string' ? input : await input.text()
      return parseProjectManifest(serialized)
    },
  }
}

export function readProjectDocument(input: string | Blob): Promise<EditorDocument> {
  return createProjectReader().read(input).then((manifest) => manifest.document)
}

