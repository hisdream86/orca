import type { TuiAgent } from '../../agent-launch/catalog/tui-agent'
import { isTuiAgent } from '../../agent-launch/catalog/tui-agent-config'
import { jsonRecord } from './slack-intake-json'

/** Non-secret settings, stored in `<userData>/fork-slack-intake-settings.json`; the token is sealed apart. */
export type SlackIntakeSettings = {
  enabled: boolean
  /** The owner's Slack user id (U…), filled from auth.test when a token is saved. */
  ownerUserId: string | null
  /** Slack workspace URL from auth.test, e.g. https://acme.slack.com/ (display only). */
  teamUrl: string | null
  pollIntervalSeconds: number
  /** Mentions by these Slack users are never handled (default: the GitHub app's notifications). */
  excludeUserIds: string[]
  maxAgeHours: number
  /** Slack channel id or name (`C…`, `eng`, `#eng`) -> project (id, name or path). */
  channelProjects: Record<string, string>
  /** Project for questions in channels without a mapping; null skips them. */
  defaultProject: string | null
  agent: TuiAgent
}

export const SLACK_INTAKE_DEFAULT_EXCLUDED_USER = 'U01U66ZPHFG'
export const SLACK_INTAKE_MIN_POLL_SECONDS = 30
export const SLACK_INTAKE_MAX_POLL_SECONDS = 3600
export const SLACK_INTAKE_MAX_AGE_HOURS_LIMIT = 24 * 7

export const DEFAULT_SLACK_INTAKE_SETTINGS: SlackIntakeSettings = {
  enabled: false,
  ownerUserId: null,
  teamUrl: null,
  pollIntervalSeconds: 60,
  excludeUserIds: [SLACK_INTAKE_DEFAULT_EXCLUDED_USER],
  maxAgeHours: 24,
  channelProjects: {},
  defaultProject: null,
  agent: 'claude'
}

const SLACK_USER_ID = /^[UW][A-Z0-9]{6,}$/

export function normalizeSlackUserId(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const id = value.trim().toUpperCase()
  return SLACK_USER_ID.test(id) ? id : null
}

/** `#Eng`, `eng` and `C0123ABCD` all key one channel; ids stay upper case, names lower case. */
export function normalizeSlackChannelKey(value: string): string | null {
  const trimmed = value.trim().replace(/^#/, '')
  if (/^[CDG][A-Z0-9]{6,}$/i.test(trimmed) && trimmed === trimmed.toUpperCase()) {
    return trimmed
  }
  const name = trimmed.toLowerCase()
  return /^[a-z0-9][a-z0-9._-]{0,79}$/.test(name) ? name : null
}

function boundedInteger(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === 'string' ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number)
    ? Math.min(max, Math.max(min, Math.round(number)))
    : fallback
}

function projectSelector(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 500) : null
}

/** Accepts any stored or user-supplied shape; unknown or malformed fields fall back to defaults. */
export function normalizeSlackIntakeSettings(value: unknown): SlackIntakeSettings {
  const input = jsonRecord(value)
  const defaults = DEFAULT_SLACK_INTAKE_SETTINGS
  const excluded = Array.isArray(input.excludeUserIds)
    ? input.excludeUserIds.map(normalizeSlackUserId).filter((id): id is string => id !== null)
    : defaults.excludeUserIds
  const channelProjects: Record<string, string> = {}
  {
    for (const [channel, project] of Object.entries(jsonRecord(input.channelProjects))) {
      const key = normalizeSlackChannelKey(channel)
      const selector = projectSelector(project)
      if (key && selector) {
        channelProjects[key] = selector
      }
    }
  }
  const teamUrl =
    typeof input.teamUrl === 'string' &&
    /^https:\/\/[a-z0-9.-]+\.slack\.com\/?$/i.test(input.teamUrl)
      ? input.teamUrl
      : null
  return {
    enabled: input.enabled === true,
    ownerUserId: normalizeSlackUserId(input.ownerUserId),
    teamUrl,
    pollIntervalSeconds: boundedInteger(
      input.pollIntervalSeconds,
      SLACK_INTAKE_MIN_POLL_SECONDS,
      SLACK_INTAKE_MAX_POLL_SECONDS,
      defaults.pollIntervalSeconds
    ),
    excludeUserIds: [...new Set(excluded)],
    maxAgeHours: boundedInteger(
      input.maxAgeHours,
      1,
      SLACK_INTAKE_MAX_AGE_HOURS_LIMIT,
      defaults.maxAgeHours
    ),
    channelProjects,
    defaultProject: projectSelector(input.defaultProject),
    agent: isTuiAgent(input.agent) ? input.agent : defaults.agent
  }
}

/** Fields a caller may change; ownerUserId and teamUrl come only from auth.test. */
export type SlackIntakeSettingsPatch = Partial<Omit<SlackIntakeSettings, 'ownerUserId' | 'teamUrl'>>

export function applySlackIntakeSettingsPatch(
  current: SlackIntakeSettings,
  patch: unknown
): SlackIntakeSettings {
  const { ownerUserId: _owner, teamUrl: _team, ...rest } = jsonRecord(patch)
  const defined = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined))
  return normalizeSlackIntakeSettings({ ...current, ...defined })
}
