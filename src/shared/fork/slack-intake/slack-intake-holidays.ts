import { jsonArray, jsonRecord } from './slack-intake-json'
import type { SlackIntakeHolidayCalendar, SlackIntakeHolidayLookup } from './slack-intake-schedule'

/** Korean public holidays from Google's public holiday calendar, cached in
 *  `<userData>/fork-slack-intake-holidays.json` beside the intake state. */

export const SLACK_INTAKE_KR_HOLIDAY_ICS_URL =
  'https://calendar.google.com/calendar/ical/ko.south_korea%23holiday%40group.v.calendar.google.com/public/basic.ics'

/** A good fetch is refreshed after a day; a failed one retried after a day, or an hour with no cache. */
export const SLACK_INTAKE_HOLIDAY_REFRESH_MS = 24 * 3600 * 1000
export const SLACK_INTAKE_HOLIDAY_RETRY_EMPTY_MS = 3600 * 1000

export type SlackIntakeHolidayCache = {
  /** Days off, local `YYYY-MM-DD`, ascending. */
  dates: string[]
  fetchedAt: number | null
  attemptedAt: number | null
  /** Why the last fetch failed; cleared by a good one. */
  error: string | null
}

export const EMPTY_SLACK_INTAKE_HOLIDAY_CACHE: SlackIntakeHolidayCache = {
  dates: [],
  fetchedAt: null,
  attemptedAt: null,
  error: null
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

function nullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function normalizeSlackIntakeHolidayCache(value: unknown): SlackIntakeHolidayCache {
  const raw = jsonRecord(value)
  return {
    dates: [
      ...new Set(
        jsonArray(raw.dates).filter(
          (date): date is string => typeof date === 'string' && DATE.test(date)
        )
      )
    ].sort(),
    fetchedAt: nullableNumber(raw.fetchedAt),
    attemptedAt: nullableNumber(raw.attemptedAt),
    error: typeof raw.error === 'string' ? raw.error.slice(0, 300) : null
  }
}

export function isSlackIntakeHolidayRefreshDue(
  cache: SlackIntakeHolidayCache,
  nowMs: number
): boolean {
  if (cache.fetchedAt !== null && nowMs - cache.fetchedAt < SLACK_INTAKE_HOLIDAY_REFRESH_MS) {
    return false
  }
  const retry =
    cache.dates.length > 0 ? SLACK_INTAKE_HOLIDAY_REFRESH_MS : SLACK_INTAKE_HOLIDAY_RETRY_EMPTY_MS
  return cache.attemptedAt === null || nowMs - cache.attemptedAt >= retry
}

export function slackIntakeHolidayLookup(cache: SlackIntakeHolidayCache): SlackIntakeHolidayLookup {
  const dates = new Set(cache.dates)
  return (date) => dates.has(date)
}

/** The first line of the event's DESCRIPTION marks a day off: "공휴일" (public
 *  holiday) in the Korean calendar, "Public holiday" in the English one. Observances
 *  ("기념일", e.g. Parents' Day) are listed too but are working days. */
const PUBLIC_HOLIDAY_MARKERS = ['공휴일', 'public holiday']

function unescapeText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_, char: string) =>
    char === 'n' || char === 'N' ? '\n' : char
  )
}

/** A day off, unless the description names something else; old exports had no descriptions. */
function isDayOff(description: string | undefined): boolean {
  if (description === undefined) {
    return true
  }
  const first = unescapeText(description).split('\n')[0]?.trim().toLowerCase() ?? ''
  return PUBLIC_HOLIDAY_MARKERS.includes(first)
}

function dateValue(line: string | undefined): number | null {
  const match = /(?:^|:)(\d{4})(\d{2})(\d{2})$/.exec(line?.trim() ?? '')
  return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null
}

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

const DAY_MS = 24 * 3600 * 1000
const MAX_EVENT_DAYS = 31

/** All-day VEVENTs that are days off, as `YYYY-MM-DD`; timed and cancelled events are ignored. */
export function parseSlackIntakeHolidayIcs(text: string): string[] {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  const dates = new Set<string>()
  let event: Record<string, string> | null = null
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      event = {}
      continue
    }
    if (line === 'END:VEVENT') {
      if (event) {
        collect(event, dates)
      }
      event = null
      continue
    }
    const colon = line.indexOf(':')
    if (event && colon > 0) {
      const [name, ...params] = line.slice(0, colon).toUpperCase().split(';')
      if (name && !(name in event)) {
        event[name] = `${params.join(';')}:${line.slice(colon + 1)}`
      }
    }
  }
  return [...dates].sort()
}

function collect(event: Record<string, string>, dates: Set<string>): void {
  const value = (name: string) => event[name]?.slice(event[name].indexOf(':') + 1)
  const start = event.DTSTART
  // All-day: `DTSTART;VALUE=DATE:20260301`, or a bare 8-digit date.
  const allDay = start !== undefined && /^(?:[^:]*VALUE=DATE)?:\d{8}$/i.test(start)
  if (!allDay || value('STATUS')?.trim().toUpperCase() === 'CANCELLED') {
    return
  }
  if (!isDayOff(value('DESCRIPTION'))) {
    return
  }
  const from = dateValue(start)
  const until = dateValue(event.DTEND)
  if (from === null) {
    return
  }
  const end = until !== null && until > from ? until : from + DAY_MS
  for (let day = from, n = 0; day < end && n < MAX_EVENT_DAYS; day += DAY_MS, n += 1) {
    dates.add(isoDate(day))
  }
}

/** What status shows about holidays: how many fall in this year and how fresh the cache is. */
export type SlackIntakeHolidayStatus = {
  calendar: SlackIntakeHolidayCalendar
  year: string
  /** Days off cached in `year`. */
  count: number
  /** False when nothing was ever fetched, so weekday rules apply on holidays too. */
  loaded: boolean
  fetchedAt: number | null
  error: string | null
}

export function slackIntakeHolidayStatus(
  cache: SlackIntakeHolidayCache,
  calendar: SlackIntakeHolidayCalendar,
  year: string
): SlackIntakeHolidayStatus {
  return {
    calendar,
    year,
    count: cache.dates.filter((date) => date.startsWith(`${year}-`)).length,
    loaded: cache.dates.length > 0,
    fetchedAt: cache.fetchedAt,
    error: cache.error
  }
}
