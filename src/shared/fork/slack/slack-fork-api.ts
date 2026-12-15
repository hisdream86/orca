import type { SlackTeamIds } from './slack-thread-url'

/** What the fork's preload exposes as `window.orcaFork`, beside upstream's `window.api`. */
export type ForkSlackApi = {
  /** Opens a thread in the Slack app; false when no team ID or Slack app is available. */
  openThreadInApp: (url: string) => Promise<boolean>
  getTeamIds: () => Promise<SlackTeamIds>
  setTeamIds: (teamIds: SlackTeamIds) => Promise<SlackTeamIds>
}

export type OrcaForkApi = {
  slack: ForkSlackApi
}

declare global {
  // oxlint-disable-next-line typescript-eslint/consistent-type-definitions -- declaration merging requires interface
  interface Window {
    /** Desktop only; absent in the web client, whose callers fall back to upstream behavior. */
    orcaFork?: OrcaForkApi
  }
}
