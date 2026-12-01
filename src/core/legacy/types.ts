export type LegacyRecord = Readonly<Record<string, unknown>>

export interface LegacyObject {
  type: string
  normalizedType: string
  raw: LegacyRecord
}

export interface LegacyCanvas {
  width: number
  height: number
  main: {
    objects: LegacyObject[]
  }
  background: LegacyRecord | null
  backgroundColor: string | null
  raw: LegacyRecord
}

export interface LegacyParseError {
  path: string
  message: string
}

export type LegacyParseResult =
  | { ok: true; value: LegacyCanvas }
  | { ok: false; errors: LegacyParseError[] }

export interface LegacyImportOptions {
  documentId: string
  name: string
  now?: string
}

export interface LegacyImportWarning {
  code:
    | 'unsupported-object'
    | 'missing-image-source'
    | 'duplicate-layer-id'
    | 'invalid-background'
  path: string
  message: string
  objectId?: string
}

export type LegacyImportResult =
  | {
    ok: true
    document: import('../document/types.js').EditorDocument
    warnings: LegacyImportWarning[]
  }
  | { ok: false; errors: LegacyParseError[] }
