import type { WorkspaceIdleSettings } from './workspace-idle-settings'

/** 0 green (under the first threshold) through 3 red (the last threshold or older). */
export type WorkspaceIdleBucket = 0 | 1 | 2 | 3

const DAY_MS = 24 * 60 * 60 * 1000

export function workspaceIdleBucket(
  sinceMs: number,
  nowMs: number,
  settings: Pick<WorkspaceIdleSettings, 'thresholdsDays'>
): WorkspaceIdleBucket {
  // A clock behind the host's reads as just now, never as old.
  const ageMs = Math.max(0, nowMs - sinceMs)
  const [yellow, orange, red] = settings.thresholdsDays
  if (ageMs < yellow * DAY_MS) {
    return 0
  }
  if (ageMs < orange * DAY_MS) {
    return 1
  }
  return ageMs < red * DAY_MS ? 2 : 3
}

/** What a row ages from: the owner's last input, else when the workspace was made (or first seen). */
export function workspaceIdleSince(
  hostInputAt: number | undefined,
  hostBaselineAt: number | undefined,
  clientCreatedAt: number | undefined
): { at: number; input: boolean } | null {
  if (isStamp(hostInputAt)) {
    return { at: hostInputAt, input: true }
  }
  const baseline = isStamp(hostBaselineAt)
    ? hostBaselineAt
    : isStamp(clientCreatedAt)
      ? clientCreatedAt
      : null
  return baseline === null ? null : { at: baseline, input: false }
}

function isStamp(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}
