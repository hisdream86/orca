import type { SlackTeamIds } from './slack-thread-url'

/** The Slack feature's key on `window.orcaFork`; see fork/core/orca-fork-api.ts. */
export type ForkSlackApi = {
  /** Opens a thread in the Slack app; false when no team ID or Slack app is available. */
  openThreadInApp: (url: string) => Promise<boolean>
  getTeamIds: () => Promise<SlackTeamIds>
  setTeamIds: (teamIds: SlackTeamIds) => Promise<SlackTeamIds>
}
