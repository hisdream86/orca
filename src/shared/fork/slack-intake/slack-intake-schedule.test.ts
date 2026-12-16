import { afterEach, describe, expect, it } from 'vitest'
import {
  isSlackIntakeHolidayRefreshDue,
  parseSlackIntakeHolidayIcs,
  slackIntakeHolidayLookup
} from './slack-intake-holidays'
import {
  slackIntakeDefaultTimezone,
  slackIntakePollPlan,
  slackIntakeWake,
  type SlackIntakeSchedule
} from './slack-intake-schedule'
import { parseSlackIntakeInterval, parseSlackIntakeWindows } from './slack-intake-schedule-syntax'
import {
  applySlackIntakeSettingsPatch,
  normalizeSlackIntakeSettings
} from './slack-intake-settings'

const MIN = 60_000
const HOUR = 60 * MIN

// A sample schedule; instants are UTC like a server's clock, KST = UTC+9.
const SEOUL: SlackIntakeSchedule = {
  timezone: 'Asia/Seoul',
  defaultIntervalSeconds: 600,
  windows: [{ days: [1, 2, 3, 4, 5], start: '08:00', end: '20:00', intervalSeconds: 60 }],
  holidays: 'kr'
}
const settings = { pollIntervalSeconds: 60, schedule: SEOUL }
const christmas = slackIntakeHolidayLookup({
  dates: ['2026-12-25'],
  fetchedAt: 1,
  attemptedAt: 1,
  error: null
})
const noHolidays = () => false
const plan = (utc: number, horizon = 10 * MIN, isHoliday = christmas) =>
  slackIntakePollPlan(settings, utc, isHoliday, horizon)

describe('slack intake schedule', () => {
  it('picks the interval from the schedule timezone, not the UTC clock', () => {
    // Wed 2026-12-16 23:30 UTC is Thu 08:30 KST: inside the weekday window.
    expect(plan(Date.UTC(2026, 11, 16, 23, 30)).intervalSeconds).toBe(60)
    // Wed 10:59 UTC = 19:59 KST (in); 11:00 UTC = 20:00 KST (end is exclusive).
    expect(plan(Date.UTC(2026, 11, 16, 10, 59)).intervalSeconds).toBe(60)
    expect(plan(Date.UTC(2026, 11, 16, 11, 0)).reason).toEqual({ kind: 'outside' })
    // Fri 2026-12-18 23:30 UTC is Sat 08:30 KST: weekend.
    expect(plan(Date.UTC(2026, 11, 18, 23, 30)).intervalSeconds).toBe(600)
    // Thu 2026-12-24 15:30 UTC is already Fri 2026-12-25 00:30 KST: a holiday all day.
    expect(plan(Date.UTC(2026, 11, 24, 15, 30)).reason).toEqual({
      kind: 'holiday',
      date: '2026-12-25'
    })
    expect(plan(Date.UTC(2026, 11, 25, 1, 0)).intervalSeconds).toBe(600)
    // Without the holiday the same Friday 10:00 KST is a window.
    expect(plan(Date.UTC(2026, 11, 25, 1, 0), 10 * MIN, noHolidays).intervalSeconds).toBe(60)
  })

  it('finds the next boundary within the horizon, and none across a holiday morning', () => {
    // Thu 07:55 KST: 10 minutes at 600s, but 08:00 KST (23:00 UTC) changes it.
    expect(plan(Date.UTC(2026, 11, 16, 22, 55, 30)).nextChangeAt).toBe(Date.UTC(2026, 11, 16, 23))
    expect(plan(Date.UTC(2026, 11, 16, 10, 59, 10), MIN).nextChangeAt).toBe(
      Date.UTC(2026, 11, 16, 11)
    )
    // Christmas 07:55 KST stays at the default past 08:00.
    expect(plan(Date.UTC(2026, 11, 24, 22, 55)).nextChangeAt).toBeNull()
    // Fri 20:00 KST through the weekend to Mon 08:00 KST (Sun 23:00 UTC).
    expect(plan(Date.UTC(2026, 11, 18, 11), 3 * 24 * HOUR, noHolidays).nextChangeAt).toBe(
      Date.UTC(2026, 11, 20, 23)
    )
  })

  it('follows the zone across a DST change', () => {
    const ny = {
      pollIntervalSeconds: 60,
      schedule: { ...SEOUL, timezone: 'America/New_York' }
    }
    // 08:00 EST is 13:00 UTC on Fri 2026-03-06; 08:00 EDT is 12:00 UTC on Mon 2026-03-09.
    expect(
      slackIntakePollPlan(ny, Date.UTC(2026, 2, 6, 12, 59), noHolidays, 0).intervalSeconds
    ).toBe(600)
    expect(
      slackIntakePollPlan(ny, Date.UTC(2026, 2, 6, 13, 0), noHolidays, 0).intervalSeconds
    ).toBe(60)
    expect(
      slackIntakePollPlan(ny, Date.UTC(2026, 2, 9, 12, 0), noHolidays, 0).intervalSeconds
    ).toBe(60)
  })

  it('uses the fixed interval without a schedule', () => {
    const fixed = slackIntakePollPlan(
      { pollIntervalSeconds: 90, schedule: null },
      Date.UTC(2026, 11, 16),
      christmas,
      HOUR
    )
    expect(fixed).toEqual({
      intervalSeconds: 90,
      reason: { kind: 'fixed' },
      local: null,
      nextChangeAt: null
    })
  })

  it('wakes at a boundary before the next poll, and polls now despite the interval', () => {
    const t0755 = Date.UTC(2026, 11, 16, 22, 55)
    const p = plan(t0755)
    expect(p.intervalSeconds).toBe(600)
    // Polled at 07:55 KST: wake at 08:00, not 08:05.
    const after = slackIntakeWake({
      plan: p,
      lastPollAt: t0755,
      backoffUntil: null,
      nowMs: t0755 + 1000,
      force: false
    })
    expect(after).toEqual({ poll: false, nextAt: Date.UTC(2026, 11, 16, 23) })
    // At 08:00 the interval is 60s, so the 07:55 poll is overdue.
    const at08 = Date.UTC(2026, 11, 16, 23)
    expect(
      slackIntakeWake({
        plan: plan(at08),
        lastPollAt: t0755,
        backoffUntil: null,
        nowMs: at08,
        force: false
      })
    ).toEqual({ poll: true, nextAt: at08 + MIN })
    // "Poll now" right after a poll polls; a rate-limit backoff still holds it.
    expect(
      slackIntakeWake({
        plan: p,
        lastPollAt: t0755,
        backoffUntil: null,
        nowMs: t0755 + 1000,
        force: true
      }).poll
    ).toBe(true)
    expect(
      slackIntakeWake({
        plan: p,
        lastPollAt: t0755,
        backoffUntil: t0755 + 30_000,
        nowMs: t0755 + 1000,
        force: true
      })
    ).toEqual({ poll: false, nextAt: t0755 + 30_000 })
  })

  it('parses the CLI window syntax and refuses what it cannot run', () => {
    expect(parseSlackIntakeWindows('Mon-Fri 08:00-20:00 60s; Fri-Mon 9:30-24:00 2m')).toEqual([
      { days: [1, 2, 3, 4, 5], start: '08:00', end: '20:00', intervalSeconds: 60 },
      { days: [1, 5, 6, 7], start: '09:30', end: '24:00', intervalSeconds: 120 }
    ])
    expect(parseSlackIntakeWindows('1-5 08:00-20:00 1m')[0].days).toEqual([1, 2, 3, 4, 5])
    expect(parseSlackIntakeInterval('10m')).toBe(600)
    expect(() => parseSlackIntakeWindows('Mon-Fri 20:00-08:00 60s')).toThrow(/same day/)
    expect(() => parseSlackIntakeWindows('Funday 08:00-20:00 60s')).toThrow(/Unknown days/)
    expect(() => parseSlackIntakeInterval('5s')).toThrow()
    expect(() => parseSlackIntakeInterval('2h')).toThrow()
  })
})

describe('slack intake settings with a schedule', () => {
  it('reads settings from before schedules as a fixed interval', () => {
    const old = normalizeSlackIntakeSettings({ enabled: true, pollIntervalSeconds: 120 })
    expect(old.schedule).toBeNull()
    expect(old.pollIntervalSeconds).toBe(120)
  })

  it('normalizes a damaged schedule instead of failing', () => {
    const settings = normalizeSlackIntakeSettings({
      pollIntervalSeconds: 60,
      schedule: {
        timezone: 'Mars/Olympus',
        defaultIntervalSeconds: 'soon',
        windows: [
          { days: [5, 1, 1, 9], start: '8:00', end: '20:00', intervalSeconds: 5 },
          { days: [], start: '08:00', end: '20:00', intervalSeconds: 60 },
          { days: [1], start: '21:00', end: '20:00', intervalSeconds: 60 },
          'nonsense'
        ],
        holidays: 'jp'
      }
    })
    expect(settings.schedule).toEqual({
      timezone: slackIntakeDefaultTimezone(),
      defaultIntervalSeconds: 60,
      windows: [{ days: [1, 5], start: '08:00', end: '20:00', intervalSeconds: 30 }],
      holidays: 'none'
    })
    expect(normalizeSlackIntakeSettings({ schedule: 'on' }).schedule).toBeNull()
  })

  it('merges schedule patches and clears with null', () => {
    const fixed = normalizeSlackIntakeSettings({ pollIntervalSeconds: 90 })
    const first = applySlackIntakeSettingsPatch(fixed, {
      schedule: { windows: SEOUL.windows, timezone: 'Asia/Seoul', holidays: 'kr' }
    })
    expect(first.schedule).toEqual({ ...SEOUL, defaultIntervalSeconds: 90 })
    const second = applySlackIntakeSettingsPatch(first, {
      schedule: { defaultIntervalSeconds: 600 },
      maxAgeHours: 12
    })
    expect(second.schedule).toEqual(SEOUL)
    expect(applySlackIntakeSettingsPatch(second, { enabled: true }).schedule).toEqual(SEOUL)
    expect(applySlackIntakeSettingsPatch(second, { schedule: null }).schedule).toBeNull()
  })
})

describe('slack intake schedule defaults', () => {
  const tz = process.env.TZ
  afterEach(() => {
    if (tz === undefined) {
      delete process.env.TZ
    } else {
      process.env.TZ = tz
    }
  })

  it('starts a first schedule in the host timezone without holidays, and keeps saved ones', () => {
    process.env.TZ = 'America/New_York'
    const first = applySlackIntakeSettingsPatch(normalizeSlackIntakeSettings({}), {
      schedule: { windows: SEOUL.windows }
    })
    expect(first.schedule?.timezone).toBe('America/New_York')
    expect(first.schedule?.holidays).toBe('none')
    expect(normalizeSlackIntakeSettings({ schedule: SEOUL }).schedule).toEqual(SEOUL)
  })
})

const ICS = [
  'BEGIN:VCALENDAR',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20261225',
  'DTEND;VALUE=DATE:20261226',
  'DESCRIPTION:공휴일',
  'SUMMARY:크리스마스',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20261224',
  'DTEND;VALUE=DATE:20261225',
  // An observance, folded over two lines, with an escaped newline: listed but a working day.
  'DESCRIPTION:기념일\\n기념일을 숨기려면 Google',
  '  Calendar',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20260924',
  'DTEND;VALUE=DATE:20260927',
  'DESCRIPTION:Public holiday',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART:20260601T090000Z',
  'DTEND:20260601T100000Z',
  'DESCRIPTION:공휴일',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20260603',
  'STATUS:CANCELLED',
  'DESCRIPTION:공휴일',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20260101',
  'END:VEVENT',
  'END:VCALENDAR'
].join('\r\n')

describe('slack intake holidays', () => {
  it('keeps all-day public holidays and drops observances, timed and cancelled events', () => {
    expect(parseSlackIntakeHolidayIcs(ICS)).toEqual([
      '2026-01-01',
      '2026-09-24',
      '2026-09-25',
      '2026-09-26',
      '2026-12-25'
    ])
  })

  it('refreshes a day after a good fetch, and retries an empty cache hourly', () => {
    const now = Date.UTC(2026, 11, 16)
    const cached = {
      dates: ['2026-12-25'],
      fetchedAt: now - 23 * HOUR,
      attemptedAt: now - 23 * HOUR,
      error: null
    }
    expect(isSlackIntakeHolidayRefreshDue(cached, now)).toBe(false)
    expect(isSlackIntakeHolidayRefreshDue(cached, now + HOUR)).toBe(true)
    const failedWithCache = {
      ...cached,
      fetchedAt: now - 48 * HOUR,
      attemptedAt: now - 2 * HOUR,
      error: 'x'
    }
    expect(isSlackIntakeHolidayRefreshDue(failedWithCache, now)).toBe(false)
    const failedEmpty = { dates: [], fetchedAt: null, attemptedAt: now - 2 * HOUR, error: 'x' }
    expect(isSlackIntakeHolidayRefreshDue(failedEmpty, now)).toBe(true)
  })
})
