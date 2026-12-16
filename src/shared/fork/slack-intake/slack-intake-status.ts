import type { SlackIntakeSettings } from './slack-intake-settings'
import type { SlackIntakeArchiveState, SlackIntakeState } from './slack-intake-state'

export type SlackIntakeTokenStatus = {
  saved: boolean
  /** How the saved token is sealed on this host; `none` refuses to save. */
  sealing: 'os-keychain' | 'host-key' | 'none' | 'unknown'
  sealingNote: string | null
}

/** `running` here, `elsewhere` when another process on this profile holds the poller lock. */
export type SlackIntakePollerStatus = 'running' | 'idle' | 'elsewhere' | 'not-started'

export type SlackIntakeStatus = {
  settings: SlackIntakeSettings
  token: SlackIntakeTokenStatus
  poller: SlackIntakePollerStatus
  /** `unreadable` and `archive` are missing from runtimes built before they existed. */
  state: Omit<
    SlackIntakeState,
    'handled' | 'failures' | 'sources' | 'threadChats' | 'unreadable' | 'archive'
  > &
    Partial<Pick<SlackIntakeState, 'unreadable'>> & { archive?: SlackIntakeArchiveStatus }
}

/** The archive as status shows it: counts, the newest paths and the folder, not the per-thread map. */
export type SlackIntakeArchiveStatus = Omit<SlackIntakeArchiveState, 'byThread'> & {
  folder: string
}

/** Failures shown once a chat has failed this many sweeps in a row. */
export const SLACK_INTAKE_ARCHIVE_REPEATED_FAILURES = 2

/** Chats whose archive or delete keeps failing, with the newest error. */
export function slackIntakeArchiveFailing(archive: SlackIntakeArchiveStatus): {
  count: number
  error: string | null
} {
  const failing = Object.values(archive.failures)
    .filter((failure) => failure.attempts >= SLACK_INTAKE_ARCHIVE_REPEATED_FAILURES)
    .sort((left, right) => right.at - left.at)
  return { count: failing.length, error: failing[0]?.error ?? null }
}

/** Channel ids whose threads intake skips because this token cannot open them. */
export function slackIntakeUnreadableChannels(status: SlackIntakeStatus): string[] {
  return Object.keys(status.state.unreadable ?? {})
}

/** Operations behind the runtime RPC methods, so behind Settings and the CLI alike. */
export type SlackIntakeControl = {
  status: () => Promise<SlackIntakeStatus>
  /** Unknown or malformed fields are ignored; ownerUserId and teamUrl only come from auth.test. */
  configure: (patch: unknown) => Promise<SlackIntakeStatus>
  /** Verifies the token with auth.test, seals it and fills the owner's user id. */
  setToken: (token: string) => Promise<SlackIntakeStatus>
  clearToken: () => Promise<SlackIntakeStatus>
  /** Polls now when this process runs the poller. */
  pollNow: () => Promise<SlackIntakeStatus>
}
