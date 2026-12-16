import {
  readSlackIntakeHolidayCache,
  writeSlackIntakeHolidayCache
} from '../../../shared/fork/slack-intake/slack-intake-files'
import {
  isSlackIntakeHolidayRefreshDue,
  parseSlackIntakeHolidayIcs,
  SLACK_INTAKE_KR_HOLIDAY_ICS_URL,
  slackIntakeHolidayLookup,
  type SlackIntakeHolidayCache
} from '../../../shared/fork/slack-intake/slack-intake-holidays'
import {
  SLACK_INTAKE_MAX_POLL_SECONDS,
  slackIntakePollPlan,
  type SlackIntakePollPlan
} from '../../../shared/fork/slack-intake/slack-intake-schedule'
import type { SlackIntakeSettings } from '../../../shared/fork/slack-intake/slack-intake-settings'
import type { SlackFetch } from './slack-web-api'

const REQUEST_TIMEOUT_MS = 20_000
const MAX_ICS_BYTES = 5 * 1024 * 1024

async function fetchKoreanHolidays(fetchImpl: SlackFetch): Promise<string[]> {
  // A plain anonymous GET of a public file: no cookies, tokens or user data.
  const response = await fetchImpl(SLACK_INTAKE_KR_HOLIDAY_ICS_URL, {
    method: 'GET',
    credentials: 'omit',
    redirect: 'follow',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  })
  if (!response.ok) {
    throw new Error(`holiday calendar returned HTTP ${response.status}`)
  }
  const text = await response.text()
  if (text.length > MAX_ICS_BYTES || !text.includes('BEGIN:VCALENDAR')) {
    throw new Error('holiday calendar is not an iCalendar file')
  }
  const dates = parseSlackIntakeHolidayIcs(text)
  if (dates.length === 0) {
    throw new Error('holiday calendar lists no public holidays')
  }
  return dates
}

/** Refreshes the cached Korean holidays when due (a day after the last good fetch). A failed
 *  fetch keeps the previous dates, so the cache carries on; it never throws. */
export async function refreshSlackIntakeHolidays(input: {
  userDataPath: string
  nowMs: number
  fetch?: SlackFetch
}): Promise<SlackIntakeHolidayCache> {
  const cache = await readSlackIntakeHolidayCache(input.userDataPath)
  if (!isSlackIntakeHolidayRefreshDue(cache, input.nowMs)) {
    return cache
  }
  let next: SlackIntakeHolidayCache
  try {
    const dates = await fetchKoreanHolidays(input.fetch ?? ((url, init) => fetch(url, init)))
    next = { dates, fetchedAt: input.nowMs, attemptedAt: input.nowMs, error: null }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    next = { ...cache, attemptedAt: input.nowMs, error: reason.slice(0, 300) }
  }
  await writeSlackIntakeHolidayCache(input.userDataPath, next).catch(() => undefined)
  return next
}

/** The interval now and the next schedule boundary within the longest interval, so within any
 *  wait; refreshes the holiday cache first when the schedule uses it. */
export async function slackIntakePlanWithHolidays(input: {
  settings: SlackIntakeSettings
  userDataPath: string
  nowMs: number
  fetch?: SlackFetch
}): Promise<SlackIntakePollPlan> {
  const { settings, nowMs } = input
  const cache =
    settings.schedule?.holidays === 'kr'
      ? await refreshSlackIntakeHolidays({
          userDataPath: input.userDataPath,
          nowMs,
          fetch: input.fetch
        })
      : null
  return slackIntakePollPlan(
    settings,
    nowMs,
    cache ? slackIntakeHolidayLookup(cache) : () => false,
    SLACK_INTAKE_MAX_POLL_SECONDS * 1000
  )
}
