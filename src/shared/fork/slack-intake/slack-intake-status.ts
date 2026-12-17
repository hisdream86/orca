import {
  slackIntakeHolidayLookup,
  slackIntakeHolidayStatus,
  type SlackIntakeHolidayCache,
  type SlackIntakeHolidayStatus
} from './slack-intake-holidays'
import {
  slackIntakeLocalTime,
  slackIntakePollPlan,
  type SlackIntakeLocalTime,
  type SlackIntakePollPlan
} from './slack-intake-schedule'
import {
  formatSlackIntakeInterval,
  formatSlackIntakeWindow,
  slackIntakeWeekdayName
} from './slack-intake-schedule-syntax'
import type { SlackIntakeSettings } from './slack-intake-settings'
import type {
  SlackIntakeArchiveState,
  SlackIntakeOutcome,
  SlackIntakeState
} from './slack-intake-state'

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
  /** The interval now and why; missing from runtimes built before schedules existed. */
  plan?: SlackIntakePollPlanStatus
  /** `unreadable`, `archive` and `backoffUntil` are missing from runtimes built before they existed. */
  state: Omit<
    SlackIntakeState,
    'handled' | 'failures' | 'sources' | 'threadChats' | 'unreadable' | 'archive' | 'backoffUntil'
  > &
    Partial<Pick<SlackIntakeState, 'unreadable' | 'backoffUntil'>> & {
      archive?: SlackIntakeArchiveStatus
    }
}

export type SlackIntakePollPlanStatus = SlackIntakePollPlan & {
  /** When the interval next changes, local to the schedule: `20:00` today, else `Mon 08:00`. */
  nextChangeLocal: string | null
  /** Null without a schedule or with holidays off. */
  holidays: SlackIntakeHolidayStatus | null
}

/** Long enough to see a weekend through to Monday morning. */
const PLAN_STATUS_HORIZON_MS = 3 * 24 * 3600 * 1000

function hhmm(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
}

function localLabel(local: SlackIntakeLocalTime, today: string | null): string {
  return local.date === today
    ? hhmm(local.minute)
    : `${slackIntakeWeekdayName(local.weekday)} ${hhmm(local.minute)}`
}

/** The plan as status shows it, holidays read from the cache only (status never fetches). */
export function slackIntakePollPlanStatus(
  settings: SlackIntakeSettings,
  nowMs: number,
  cache: SlackIntakeHolidayCache
): SlackIntakePollPlanStatus {
  const schedule = settings.schedule
  const useHolidays = schedule !== null && schedule.holidays !== 'none'
  const plan = slackIntakePollPlan(
    settings,
    nowMs,
    useHolidays ? slackIntakeHolidayLookup(cache) : () => false,
    PLAN_STATUS_HORIZON_MS
  )
  return {
    ...plan,
    nextChangeLocal:
      schedule && plan.nextChangeAt !== null
        ? localLabel(
            slackIntakeLocalTime(schedule.timezone, plan.nextChangeAt),
            plan.local?.date ?? null
          )
        : null,
    holidays:
      useHolidays && plan.local
        ? slackIntakeHolidayStatus(cache, schedule.holidays, plan.local.date.slice(0, 4))
        : null
  }
}

function holidayLine(holidays: SlackIntakeHolidayStatus, time: (ms: number) => string): string {
  if (!holidays.loaded) {
    return `Holidays: not loaded ${holidays.error ? `(${holidays.error})` : 'yet'}; holidays follow the weekday rules until they load`
  }
  const updated = holidays.fetchedAt === null ? '' : `, updated ${time(holidays.fetchedAt)}`
  const failed = holidays.error ? `; last refresh failed (${holidays.error}), using the cache` : ''
  return `Holidays: Korean public holidays, ${holidays.count} day${holidays.count === 1 ? '' : 's'} in ${holidays.year}${updated}${failed}`
}

/** Status lines for the interval now and why, the schedule and the holiday cache. */
export function slackIntakePlanLines(
  status: Pick<SlackIntakeStatus, 'settings' | 'plan'>,
  time: (ms: number) => string
): string[] {
  const { settings, plan } = status
  const schedule = settings.schedule
  if (!plan || !schedule || plan.reason.kind === 'fixed' || !plan.local) {
    return [
      `Interval ${formatSlackIntakeInterval(plan?.intervalSeconds ?? settings.pollIntervalSeconds)} (fixed, no schedule)`
    ]
  }
  const zone = schedule.timezone
  const why =
    plan.reason.kind === 'window'
      ? `${formatSlackIntakeWindow(plan.reason.window, false)} ${zone}`
      : plan.reason.kind === 'holiday'
        ? `holiday ${plan.reason.date} ${zone}`
        : `${slackIntakeWeekdayName(plan.local.weekday)} ${hhmm(plan.local.minute)} ${zone}, outside the windows`
  const until = plan.nextChangeLocal ? ` until ${plan.nextChangeLocal}` : ''
  const windows = schedule.windows.map((window) => formatSlackIntakeWindow(window)).join('; ')
  return [
    `Interval ${formatSlackIntakeInterval(plan.intervalSeconds)} now (${why})${until}`,
    `Schedule (${zone}): ${windows || 'no windows'}; ${formatSlackIntakeInterval(schedule.defaultIntervalSeconds)} otherwise${schedule.holidays === 'none' ? '' : ' and on holidays'}`,
    plan.holidays ? holidayLine(plan.holidays, time) : 'Holidays: off'
  ]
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

/** `Recent messages (2 handed off, 1 skipped):` over the recent rows, counted by action. */
export function slackIntakeRecentHeader(recent: readonly SlackIntakeOutcome[]): string {
  const count = (action: SlackIntakeOutcome['action']): number =>
    recent.filter((outcome) => outcome.action === action).length
  const parts = [
    [count('handed-off'), 'handed off'],
    [count('skipped'), 'skipped'],
    [count('failed'), 'failed']
  ]
    .filter(([n]) => n !== 0)
    .map(([n, label]) => `${n} ${label}`)
  return `Recent messages (${parts.join(', ')}):`
}

/** One recent row for the CLI; a skipped row names its author, since most skips are about who wrote it. */
export function slackIntakeOutcomeLine(
  outcome: SlackIntakeOutcome,
  time: (ms: number) => string
): string {
  const where = outcome.channelName ? `#${outcome.channelName}` : outcome.channelId
  const author = outcome.action === 'skipped' && outcome.author ? ` (from ${outcome.author})` : ''
  const link = outcome.permalink ? `  ${outcome.permalink}` : ''
  return `  ${time(outcome.at)}  ${outcome.kind}  ${where}  ${outcome.action}: ${outcome.detail}${author}${link}`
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
