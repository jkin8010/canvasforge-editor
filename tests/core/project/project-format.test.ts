import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../../src/core/index.js'
import {
  parseProjectManifest,
  serializeProjectManifest,
} from '../../../src/core/project/project-format.js'

describe('project format', () => {
  it('round-trips a versioned document and preserves extension data', () => {
    const document = createEmptyDocument({
      id: 'project-test',
      name: 'Project',
      width: 200,
      height: 100,
    })
    document.extensionData = { source: 'test', unknown: { keep: true } }

    const manifest = parseProjectManifest(serializeProjectManifest({ document }))

    expect(manifest.format).toBe('canvasforge-project')
    expect(manifest.version).toBe(1)
    expect(manifest.document).toEqual(document)
  })

  it('rejects malformed and unsupported project manifests', () => {
    expect(() => parseProjectManifest('{}')).toThrow(/Invalid project manifest/)
    expect(() => parseProjectManifest(JSON.stringify({
      format: 'canvasforge-project',
      version: 99,
      document: {},
    }))).toThrow(/Unsupported project version/)
  })
})
