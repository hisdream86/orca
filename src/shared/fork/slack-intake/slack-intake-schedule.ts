import { jsonArray, jsonRecord } from './slack-intake-json'

/** Time-of-day polling: windows on some weekdays poll at their own interval; any other time,
 *  and all day on a public holiday, polls at the default interval. All in the schedule's timezone. */

export const SLACK_INTAKE_MIN_POLL_SECONDS = 30
export const SLACK_INTAKE_MAX_POLL_SECONDS = 3600
export const SLACK_INTAKE_MAX_WINDOWS = 8

/** `kr`: Korean public holidays from Google's public calendar; `none`: no holidays. */
export type SlackIntakeHolidayCalendar = 'kr' | 'none'

export const SLACK_INTAKE_DEFAULT_HOLIDAYS: SlackIntakeHolidayCalendar = 'none'

export type SlackIntakeScheduleWindow = {
  /** ISO weekdays, 1 = Monday ... 7 = Sunday, ascending. */
  days: number[]
  /** Local `HH:MM`; start inclusive, end exclusive (`24:00` is midnight). */
  start: string
  end: string
  intervalSeconds: number
}

export type SlackIntakeSchedule = {
  /** IANA timezone the windows and holidays are read in. */
  timezone: string
  /** Outside every window, and all day on holidays. */
  defaultIntervalSeconds: number
  windows: SlackIntakeScheduleWindow[]
  holidays: SlackIntakeHolidayCalendar
}

export function boundedPollSeconds(value: unknown, fallback: number): number {
  const number = typeof value === 'string' ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number)
    ? Math.min(
        SLACK_INTAKE_MAX_POLL_SECONDS,
        Math.max(SLACK_INTAKE_MIN_POLL_SECONDS, Math.round(number))
      )
    : fallback
}

/** The canonical IANA name, or null when this runtime does not know the zone. */
export function canonicalTimezone(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) {
    return null
  }
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: value.trim() }).resolvedOptions().timeZone
  } catch {
    return null
  }
}

/** The zone this host's clock is set to, or UTC when the runtime cannot name it. */
export function slackIntakeDefaultTimezone(): string {
  return canonicalTimezone(new Intl.DateTimeFormat().resolvedOptions().timeZone) ?? 'UTC'
}

/** `HH:MM` -> minutes after midnight, 0..1440. */
export function minutesOf(value: unknown): number | null {
  if (typeof value !== 'string') {
    return null
  }
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!match) {
    return null
  }
  const minutes = Number(match[1]) * 60 + Number(match[2])
  return Number(match[2]) < 60 && minutes <= 1440 ? minutes : null
}

export function clock(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

function normalizeWindow(value: unknown, fallback: number): SlackIntakeScheduleWindow | null {
  const raw = jsonRecord(value)
  const days = [
    ...new Set(
      jsonArray(raw.days).filter(
        (day): day is number =>
          typeof day === 'number' && Number.isInteger(day) && day >= 1 && day <= 7
      )
    )
  ].sort((left, right) => left - right)
  const start = minutesOf(raw.start)
  const end = minutesOf(raw.end)
  if (days.length === 0 || start === null || end === null || start >= end) {
    return null
  }
  return {
    days,
    start: clock(start),
    end: clock(end),
    intervalSeconds: boundedPollSeconds(raw.intervalSeconds, fallback)
  }
}

/** A stored or patched schedule; null when absent. Bad fields fall back, bad windows are dropped. */
export function normalizeSlackIntakeSchedule(
  value: unknown,
  fallbackIntervalSeconds: number
): SlackIntakeSchedule | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const raw = jsonRecord(value)
  const defaultIntervalSeconds = boundedPollSeconds(
    raw.defaultIntervalSeconds,
    fallbackIntervalSeconds
  )
  return {
    timezone: canonicalTimezone(raw.timezone) ?? slackIntakeDefaultTimezone(),
    defaultIntervalSeconds,
    windows: jsonArray(raw.windows)
      .map((window) => normalizeWindow(window, defaultIntervalSeconds))
      .filter((window): window is SlackIntakeScheduleWindow => window !== null)
      .slice(0, SLACK_INTAKE_MAX_WINDOWS),
    holidays:
      raw.holidays === 'kr' || raw.holidays === 'none'
        ? raw.holidays
        : SLACK_INTAKE_DEFAULT_HOLIDAYS
  }
}

export const FULL_DAY_NAMES = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday'
]
export const DAY_NAMES = FULL_DAY_NAMES.map((name) => name.slice(0, 3))
// --- Picking the interval -------------------------------------------------------------------

export type SlackIntakeLocalTime = {
  /** `YYYY-MM-DD` in the schedule's timezone. */
  date: string
  /** ISO weekday, 1 = Monday. */
  weekday: number
  /** Minutes after local midnight. */
  minute: number
}

const formatters = new Map<string, Intl.DateTimeFormat>()

export function slackIntakeLocalTime(timezone: string, ms: number): SlackIntakeLocalTime {
  let format = formatters.get(timezone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit'
    })
    formatters.set(timezone, format)
  }
  const parts = Object.fromEntries(format.formatToParts(ms).map((part) => [part.type, part.value]))
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: DAY_NAMES.indexOf(String(parts.weekday).toLowerCase().slice(0, 3)) + 1,
    minute: (Number(parts.hour) % 24) * 60 + Number(parts.minute)
  }
}

/** Is this local `YYYY-MM-DD` a holiday? */
export type SlackIntakeHolidayLookup = (date: string) => boolean

export type SlackIntakePollReason =
  | { kind: 'fixed' }
  | { kind: 'window'; window: SlackIntakeScheduleWindow }
  | { kind: 'holiday'; date: string }
  | { kind: 'outside' }

export type SlackIntakePollPlan = {
  intervalSeconds: number
  reason: SlackIntakePollReason
  /** Local time now, in the schedule's timezone; null without a schedule. */
  local: SlackIntakeLocalTime | null
  /** The first minute, within the horizon, at which the interval changes. */
  nextChangeAt: number | null
}

function decide(
  schedule: SlackIntakeSchedule,
  ms: number,
  isHoliday: SlackIntakeHolidayLookup
): { intervalSeconds: number; reason: SlackIntakePollReason; local: SlackIntakeLocalTime } {
  const local = slackIntakeLocalTime(schedule.timezone, ms)
  if (schedule.holidays !== 'none' && isHoliday(local.date)) {
    return {
      intervalSeconds: schedule.defaultIntervalSeconds,
      reason: { kind: 'holiday', date: local.date },
      local
    }
  }
  const window = schedule.windows.find(
    (candidate) =>
      candidate.days.includes(local.weekday) &&
      local.minute >= (minutesOf(candidate.start) ?? 0) &&
      local.minute < (minutesOf(candidate.end) ?? 0)
  )
  return window
    ? { intervalSeconds: window.intervalSeconds, reason: { kind: 'window', window }, local }
    : { intervalSeconds: schedule.defaultIntervalSeconds, reason: { kind: 'outside' }, local }
}

/** The interval at `nowMs`, and when it next changes within `horizonMs` (minute steps, so DST
 *  and any offset are read from the timezone itself rather than computed). */
export function slackIntakePollPlan(
  settings: { pollIntervalSeconds: number; schedule: SlackIntakeSchedule | null },
  nowMs: number,
  isHoliday: SlackIntakeHolidayLookup,
  horizonMs: number
): SlackIntakePollPlan {
  const { schedule } = settings
  if (!schedule) {
    return {
      intervalSeconds: settings.pollIntervalSeconds,
      reason: { kind: 'fixed' },
      local: null,
      nextChangeAt: null
    }
  }
  const current = decide(schedule, nowMs, isHoliday)
  let nextChangeAt: number | null = null
  for (
    let at = Math.floor(nowMs / 60_000) * 60_000 + 60_000;
    at <= nowMs + horizonMs;
    at += 60_000
  ) {
    if (decide(schedule, at, isHoliday).intervalSeconds !== current.intervalSeconds) {
      nextChangeAt = at
      break
    }
  }
  return { ...current, nextChangeAt }
}

// --- When to wake ---------------------------------------------------------------------------

/** Poll now or not, and when to wake next. The interval is re-read on every wake, so a schedule
 *  boundary that comes first (08:00 during a 10-minute wait) wakes the poller to re-decide. A
 *  rate-limit backoff holds every poll; `force` ("poll now") skips only the interval. */
export function slackIntakeWake(input: {
  plan: Pick<SlackIntakePollPlan, 'intervalSeconds' | 'nextChangeAt'>
  lastPollAt: number | null
  backoffUntil: number | null
  nowMs: number
  force: boolean
}): { poll: boolean; nextAt: number } {
  const { plan, nowMs } = input
  const interval = plan.intervalSeconds * 1000
  const boundary = plan.nextChangeAt ?? Infinity
  const backoff = input.backoffUntil ?? 0
  const due = input.force ? backoff : Math.max(backoff, (input.lastPollAt ?? -Infinity) + interval)
  return nowMs < due
    ? { poll: false, nextAt: Math.min(due, boundary) }
    : { poll: true, nextAt: Math.min(nowMs + interval, boundary) }
}
