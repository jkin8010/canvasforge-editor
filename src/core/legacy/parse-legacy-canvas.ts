import type {
  LegacyCanvas,
  LegacyObject,
  LegacyParseError,
  LegacyParseResult,
  LegacyRecord,
} from './types.js'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isFinitePositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function invalid(path: string, message: string): LegacyParseResult {
  return { ok: false, errors: [{ path, message }] }
}

function parseInput(input: unknown):
  | { ok: true; value: LegacyRecord }
  | { ok: false; errors: LegacyParseError[] } {
  let value = input
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input) as unknown
    } catch {
      return { ok: false, errors: [{ path: '$', message: 'Invalid JSON' }] }
    }
  }

  if (!isPlainObject(value)) {
    return {
      ok: false,
      errors: [{ path: '$', message: 'Expected a plain object' }],
    }
  }
  return { ok: true, value }
}

export function parseLegacyCanvas(input: unknown): LegacyParseResult {
  const inputResult = parseInput(input)
  if (!inputResult.ok) return inputResult
  const parsedInput = inputResult.value

  if (!isFinitePositiveNumber(parsedInput.width)) {
    return invalid('$.width', 'Expected a finite positive number')
  }
  if (!isFinitePositiveNumber(parsedInput.height)) {
    return invalid('$.height', 'Expected a finite positive number')
  }
  if (!isPlainObject(parsedInput.main)) {
    return invalid('$.main', 'Expected a plain object')
  }
  if (!Array.isArray(parsedInput.main.objects)) {
    return invalid('$.main.objects', 'Expected an array')
  }

  const objects: LegacyObject[] = []
  for (const [index, object] of parsedInput.main.objects.entries()) {
    if (!isPlainObject(object)) {
      return invalid(`$.main.objects[${index}]`, 'Expected a plain object')
    }
    const type = typeof object.type === 'string' ? object.type : ''
    objects.push({
      type,
      normalizedType: type.toLowerCase(),
      raw: object,
    })
  }

  let background: LegacyRecord | null = null
  if (parsedInput.background !== null && parsedInput.background !== undefined) {
    if (!isPlainObject(parsedInput.background)) {
      return invalid('$.background', 'Expected a plain object or null')
    }
    background = parsedInput.background
  }

  let backgroundColor: string | null = null
  if (parsedInput.backgroundColor !== null && parsedInput.backgroundColor !== undefined) {
    if (typeof parsedInput.backgroundColor !== 'string') {
      return invalid('$.backgroundColor', 'Expected a string or null')
    }
    backgroundColor = parsedInput.backgroundColor
  }

  const canvas: LegacyCanvas = {
    width: parsedInput.width,
    height: parsedInput.height,
    main: { objects },
    background,
    backgroundColor,
    raw: parsedInput,
  }
  return { ok: true, value: canvas }
}
