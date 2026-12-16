import { isWorkspaceIdleRecord } from './workspace-idle-settings'

/** Runtime RPC: each host answers for its own workspaces, so every client paints the same age. */
export const FORK_WORKSPACE_IDLE_RPC = {
  list: 'forkWorkspaceIdle.list'
} as const

/** Per worktree id on the answering host. */
export type WorkspaceIdleHostSnapshot = {
  /** When the owner last typed in one of its terminals or sent one of its chats a message. */
  inputAt: Record<string, number>
  /** When it was created, or first seen by this feature when the host has no creation time. */
  baselineAt: Record<string, number>
}

export function normalizeWorkspaceIdleStamps(value: unknown): Record<string, number> {
  if (!isWorkspaceIdleRecord(value)) {
    return {}
  }
  const out: Record<string, number> = {}
  for (const [key, at] of Object.entries(value)) {
    if (typeof at === 'number' && Number.isFinite(at) && at > 0) {
      out[key] = at
    }
  }
  return out
}

/** A host on another build may answer another shape; keep only valid stamps. */
export function normalizeWorkspaceIdleHostSnapshot(value: unknown): WorkspaceIdleHostSnapshot {
  const record = isWorkspaceIdleRecord(value) ? value : {}
  return {
    inputAt: normalizeWorkspaceIdleStamps(record.inputAt),
    baselineAt: normalizeWorkspaceIdleStamps(record.baselineAt)
  }
}
