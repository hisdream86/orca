import type { SlackIntakeSettings } from './slack-intake-settings'
import type { SlackIntakeState } from './slack-intake-state'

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
  /** `unreadable` is missing from runtimes built before it existed. */
  state: Omit<SlackIntakeState, 'handled' | 'failures' | 'sources' | 'threadChats' | 'unreadable'> &
    Partial<Pick<SlackIntakeState, 'unreadable'>>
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
