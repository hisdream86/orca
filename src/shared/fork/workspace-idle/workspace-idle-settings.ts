/** Fork-only display settings for sidebar idle colors, in their own userData file, never GlobalSettings. */
export type WorkspaceIdleSettings = {
  enabled: boolean
  /** Ascending day thresholds where a row turns yellow, orange and red. */
  thresholdsDays: [number, number, number]
}

export const DEFAULT_WORKSPACE_IDLE_SETTINGS: WorkspaceIdleSettings = {
  enabled: true,
  thresholdsDays: [1, 3, 7]
}

export const WORKSPACE_IDLE_SETTINGS_FILE_NAME = 'fork-workspace-idle-settings.json'

const MAX_THRESHOLD_DAYS = 3650

function validThresholds(value: unknown): [number, number, number] | null {
  if (!Array.isArray(value) || value.length !== 3) {
    return null
  }
  const [a, b, c] = value
  const ok = (n: unknown): n is number =>
    typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= MAX_THRESHOLD_DAYS
  return ok(a) && ok(b) && ok(c) && a < b && b < c ? [a, b, c] : null
}

/** A JSON object, the shape every fork file and host answer is read as. */
export function isWorkspaceIdleRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Only well-typed keys; a bad write never changes a setting. */
export function validWorkspaceIdleSettings(value: unknown): Partial<WorkspaceIdleSettings> {
  if (!isWorkspaceIdleRecord(value)) {
    return {}
  }
  const thresholdsDays = validThresholds(value.thresholdsDays)
  return {
    ...(typeof value.enabled === 'boolean' ? { enabled: value.enabled } : {}),
    ...(thresholdsDays ? { thresholdsDays } : {})
  }
}

export function normalizeWorkspaceIdleSettings(value: unknown): WorkspaceIdleSettings {
  return { ...DEFAULT_WORKSPACE_IDLE_SETTINGS, ...validWorkspaceIdleSettings(value) }
}
