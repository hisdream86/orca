import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readSlackIntakeHolidayCache } from '../../../shared/fork/slack-intake/slack-intake-files'
import { SLACK_INTAKE_KR_HOLIDAY_ICS_URL } from '../../../shared/fork/slack-intake/slack-intake-holidays'
import { slackIntakePollPlanStatus } from '../../../shared/fork/slack-intake/slack-intake-status'
import { normalizeSlackIntakeSettings } from '../../../shared/fork/slack-intake/slack-intake-settings'
import { refreshSlackIntakeHolidays } from './slack-intake-holiday-calendar'

const DAY = 24 * 3600 * 1000
// Fri 2026-12-25 10:00 KST.
const CHRISTMAS = Date.UTC(2026, 11, 25, 1)
const ICS = [
  'BEGIN:VCALENDAR',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20261225',
  'DTEND;VALUE=DATE:20261226',
  'DESCRIPTION:공휴일',
  'END:VEVENT',
  'END:VCALENDAR'
].join('\r\n')

const settings = normalizeSlackIntakeSettings({
  schedule: {
    timezone: 'Asia/Seoul',
    defaultIntervalSeconds: 600,
    windows: [{ days: [1, 2, 3, 4, 5], start: '08:00', end: '20:00', intervalSeconds: 60 }],
    holidays: 'kr'
  }
})

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'slack-intake-holidays-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('slack intake holiday calendar', () => {
  it('falls back to weekday rules without a cache, then keeps the cache through failures', async () => {
    const down = vi.fn(async () => {
      throw new Error('offline')
    })
    const failed = await refreshSlackIntakeHolidays({
      userDataPath: dir,
      nowMs: CHRISTMAS,
      fetch: down
    })
    expect(failed).toMatchObject({ dates: [], error: 'offline' })
    let status = slackIntakePollPlanStatus(settings, CHRISTMAS, failed)
    expect(status.intervalSeconds).toBe(60)
    expect(status.holidays).toMatchObject({ loaded: false, error: 'offline' })

    const up = vi.fn(async (url: string, init: RequestInit) => {
      // Anonymous GET of the public file: no auth header, no cookies, no body.
      expect(url).toBe(SLACK_INTAKE_KR_HOLIDAY_ICS_URL)
      expect(init).toMatchObject({ method: 'GET', credentials: 'omit' })
      expect(init.headers).toBeUndefined()
      expect(init.body).toBeUndefined()
      return new Response(ICS, { status: 200 })
    })
    await refreshSlackIntakeHolidays({ userDataPath: dir, nowMs: CHRISTMAS + 3600_000, fetch: up })
    // Within a day nothing is fetched again.
    await refreshSlackIntakeHolidays({
      userDataPath: dir,
      nowMs: CHRISTMAS + 2 * 3600_000,
      fetch: up
    })
    expect(up).toHaveBeenCalledTimes(1)

    const stale = await refreshSlackIntakeHolidays({
      userDataPath: dir,
      nowMs: CHRISTMAS + 2 * DAY,
      fetch: async () => new Response('<html>busy</html>', { status: 503 })
    })
    expect(stale).toMatchObject({
      dates: ['2026-12-25'],
      error: 'holiday calendar returned HTTP 503'
    })
    expect(await readSlackIntakeHolidayCache(dir)).toEqual(stale)
    status = slackIntakePollPlanStatus(settings, CHRISTMAS, stale)
    expect(status.intervalSeconds).toBe(600)
    expect(status.reason).toEqual({ kind: 'holiday', date: '2026-12-25' })
    expect(status.holidays).toMatchObject({ year: '2026', count: 1, loaded: true })
  })

  it('keeps the cache when the calendar lists no public holidays', async () => {
    await refreshSlackIntakeHolidays({
      userDataPath: dir,
      nowMs: CHRISTMAS,
      fetch: async () => new Response(ICS, { status: 200 })
    })
    const empty = await refreshSlackIntakeHolidays({
      userDataPath: dir,
      nowMs: CHRISTMAS + 2 * DAY,
      fetch: async () => new Response('BEGIN:VCALENDAR\r\nEND:VCALENDAR', { status: 200 })
    })
    expect(empty.dates).toEqual(['2026-12-25'])
    expect(empty.error).toMatch(/no public holidays/)
  })
})
