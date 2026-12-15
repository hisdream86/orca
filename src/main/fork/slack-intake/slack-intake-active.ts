import type { SlackIntakeService } from './slack-intake-service'

/** The poller this process runs, if any; kept apart so busy checks import nothing heavy. */
let active: SlackIntakeService | null = null

export function activeSlackIntakeService(): SlackIntakeService | null {
  return active
}

export function setActiveSlackIntakeService(service: SlackIntakeService | null): void {
  active = service
}

/** Keeps an orcad host from idling out while it is the profile's active poller. */
export function forkSlackIntakeKeepsHostBusy(): boolean {
  return active?.keepsHostBusy() ?? false
}
