/** Untyped JSON (Slack responses, stored files, errors) read field by field without casts. */
export type JsonRecord = Record<string, unknown>

export function jsonRecord(value: unknown): JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {}
}

export function jsonArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function jsonString(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

export function errorCode(error: unknown): string | undefined {
  const code = jsonRecord(error).code
  return typeof code === 'string' ? code : undefined
}
