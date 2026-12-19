import { jsonRecord } from './slack-intake-json'
import {
  boundedPollSeconds,
  normalizeSlackIntakeSchedule,
  SLACK_INTAKE_DEFAULT_HOLIDAYS,
  slackIntakeDefaultTimezone,
  type SlackIntakeSchedule
} from './slack-intake-schedule'

export {
  SLACK_INTAKE_MAX_POLL_SECONDS,
  SLACK_INTAKE_MIN_POLL_SECONDS
} from './slack-intake-schedule'

/** What the poller detects: @mentions of the owner, replies in threads the owner took part in, DMs. */
export type SlackIntakeKind = 'mention' | 'thread-reply' | 'dm'

export const SLACK_INTAKE_KINDS: readonly SlackIntakeKind[] = ['mention', 'thread-reply', 'dm']

export function isSlackIntakeKind(value: unknown): value is SlackIntakeKind {
  return SLACK_INTAKE_KINDS.some((kind) => kind === value)
}

/** Non-secret settings, stored in `<userData>/fork-slack-intake-settings.json`; the token is sealed apart. */
export type SlackIntakeSettings = {
  enabled: boolean
  /** The owner's Slack user id (U…), filled from auth.test when a token is saved. */
  ownerUserId: string | null
  /** Slack workspace URL from auth.test, e.g. https://acme.slack.com/ (display only). */
  teamUrl: string | null
  /** Seconds between polls when there is no schedule. */
  pollIntervalSeconds: number
  /** Time-of-day intervals; null polls every pollIntervalSeconds. */
  schedule: SlackIntakeSchedule | null
  /** Messages from these Slack users are never handed off, e.g. a notification bot (default: none). */
  excludeUserIds: string[]
  /** Bots (`bot_id`, B...) that post people's messages for them, such as a translation app: their
   *  messages count as the person named in the message's `username` (default: none). */
  relayBotIds: string[]
  maxAgeHours: number
  /** The Orca bot on this runtime each new message is handed to (`bot:<name>`). */
  handoffBot: string
  /** Kinds that are detected, in SLACK_INTAKE_KINDS order. */
  kinds: SlackIntakeKind[]
}

export const SLACK_INTAKE_MAX_AGE_HOURS_LIMIT = 24 * 7
export const SLACK_INTAKE_DEFAULT_BOT = 'Taskcatcher'

export const DEFAULT_SLACK_INTAKE_SETTINGS: SlackIntakeSettings = {
  enabled: false,
  ownerUserId: null,
  teamUrl: null,
  pollIntervalSeconds: 60,
  schedule: null,
  excludeUserIds: [],
  relayBotIds: [],
  maxAgeHours: 24,
  handoffBot: SLACK_INTAKE_DEFAULT_BOT,
  kinds: [...SLACK_INTAKE_KINDS]
}

const SLACK_USER_ID = /^[UW][A-Z0-9]{6,}$/

export function normalizeSlackUserId(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const id = value.trim().toUpperCase()
  return SLACK_USER_ID.test(id) ? id : null
}

const SLACK_BOT_ID = /^B[A-Z0-9]{6,}$/

export function normalizeSlackBotId(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const id = value.trim().toUpperCase()
  return SLACK_BOT_ID.test(id) ? id : null
}

function idList(value: unknown, normalize: (id: unknown) => string | null): string[] | null {
  return Array.isArray(value)
    ? [...new Set(value.map(normalize).filter((id): id is string => id !== null))]
    : null
}

function boundedInteger(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === 'string' ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number)
    ? Math.min(max, Math.max(min, Math.round(number)))
    : fallback
}

/** A bot is named as `orca bot list` prints it; control characters never reach an address. */
function botName(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const name = value.trim().replace(/^bot:/i, '').trim()
  const control = [...name].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
  return name && name.length <= 80 && !control ? name : null
}

function kindList(value: unknown): SlackIntakeKind[] | null {
  return Array.isArray(value) ? SLACK_INTAKE_KINDS.filter((kind) => value.includes(kind)) : null
}

/** Accepts any stored or user-supplied shape; unknown or malformed fields fall back to defaults. */
export function normalizeSlackIntakeSettings(value: unknown): SlackIntakeSettings {
  const input = jsonRecord(value)
  const defaults = DEFAULT_SLACK_INTAKE_SETTINGS
  const teamUrl =
    typeof input.teamUrl === 'string' &&
    /^https:\/\/[a-z0-9.-]+\.slack\.com\/?$/i.test(input.teamUrl)
      ? input.teamUrl
      : null
  const pollIntervalSeconds = boundedPollSeconds(
    input.pollIntervalSeconds,
    defaults.pollIntervalSeconds
  )
  return {
    enabled: input.enabled === true,
    ownerUserId: normalizeSlackUserId(input.ownerUserId),
    teamUrl,
    pollIntervalSeconds,
    schedule: normalizeSlackIntakeSchedule(input.schedule, pollIntervalSeconds),
    excludeUserIds: idList(input.excludeUserIds, normalizeSlackUserId) ?? defaults.excludeUserIds,
    relayBotIds: idList(input.relayBotIds, normalizeSlackBotId) ?? defaults.relayBotIds,
    maxAgeHours: boundedInteger(
      input.maxAgeHours,
      1,
      SLACK_INTAKE_MAX_AGE_HOURS_LIMIT,
      defaults.maxAgeHours
    ),
    handoffBot: botName(input.handoffBot) ?? defaults.handoffBot,
    kinds: kindList(input.kinds) ?? [...defaults.kinds]
  }
}

/** Fields a caller may change; ownerUserId and teamUrl come only from auth.test. `schedule`
 *  null clears it; an object changes only the fields it names, starting from the current
 *  schedule or, when there is none, this host's timezone, the fixed interval, no windows and no
 *  holidays. `addRelayBotIds` and `removeRelayBotIds` change the relay list in place. */
export type SlackIntakeSettingsPatch = Partial<
  Omit<SlackIntakeSettings, 'ownerUserId' | 'teamUrl' | 'schedule'>
> & {
  schedule?: Partial<SlackIntakeSchedule> | null
  addRelayBotIds?: string[]
  removeRelayBotIds?: string[]
}

function definedFields(value: unknown): Record<string, unknown> {
  return Object.fromEntries(Object.entries(jsonRecord(value)).filter(([, v]) => v !== undefined))
}

export function applySlackIntakeSettingsPatch(
  current: SlackIntakeSettings,
  patch: unknown
): SlackIntakeSettings {
  const {
    ownerUserId: _owner,
    teamUrl: _team,
    schedule,
    addRelayBotIds,
    removeRelayBotIds,
    ...rest
  } = definedFields(patch)
  const next: Record<string, unknown> = { ...current, ...rest }
  const removed = new Set(idList(removeRelayBotIds, normalizeSlackBotId))
  const relays = idList(next.relayBotIds, normalizeSlackBotId) ?? current.relayBotIds
  next.relayBotIds = [...relays, ...(idList(addRelayBotIds, normalizeSlackBotId) ?? [])].filter(
    (id) => !removed.has(id)
  )
  if (schedule === null) {
    next.schedule = null
  } else if (schedule !== undefined) {
    const base: SlackIntakeSchedule = current.schedule ?? {
      timezone: slackIntakeDefaultTimezone(),
      defaultIntervalSeconds: current.pollIntervalSeconds,
      windows: [],
      holidays: SLACK_INTAKE_DEFAULT_HOLIDAYS
    }
    next.schedule = { ...base, ...definedFields(schedule) }
  }
  return normalizeSlackIntakeSettings(next)
}
