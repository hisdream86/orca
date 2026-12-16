/** Fork-only Slack display settings, stored in their own userData file, never in GlobalSettings. */
export type SlackCardSettings = {
  /** The latest linked thread's label beside the card's Slack badge; the key predates the badge. */
  showThreadsOnCards: boolean
}

export const DEFAULT_SLACK_CARD_SETTINGS: SlackCardSettings = { showThreadsOnCards: true }

export const SLACK_CARD_SETTINGS_FILE_NAME = 'fork-slack-settings.json'

/** Only well-typed keys; anything else is dropped so a bad write never changes a setting. */
export function validSlackCardSettings(value: unknown): Partial<SlackCardSettings> {
  return value &&
    typeof value === 'object' &&
    'showThreadsOnCards' in value &&
    typeof value.showThreadsOnCards === 'boolean'
    ? { showThreadsOnCards: value.showThreadsOnCards }
    : {}
}

export function normalizeSlackCardSettings(value: unknown): SlackCardSettings {
  return { ...DEFAULT_SLACK_CARD_SETTINGS, ...validSlackCardSettings(value) }
}
