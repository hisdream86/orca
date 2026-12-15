import type { SlackIntakeStatus } from './slack-intake-status'

/** The `slackIntake` key on `window.orcaFork`; see fork/core/orca-fork-api.ts. */
export type ForkSlackIntakeApi = {
  status: () => Promise<SlackIntakeStatus>
  /** A partial SlackIntakeSettingsPatch; main normalizes it. */
  configure: (patch: Record<string, unknown>) => Promise<SlackIntakeStatus>
  setToken: (token: string) => Promise<SlackIntakeStatus>
  clearToken: () => Promise<SlackIntakeStatus>
  pollNow: () => Promise<SlackIntakeStatus>
}
