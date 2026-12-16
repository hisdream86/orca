import {
  clock,
  DAY_NAMES,
  FULL_DAY_NAMES,
  minutesOf,
  SLACK_INTAKE_MAX_POLL_SECONDS,
  SLACK_INTAKE_MAX_WINDOWS,
  SLACK_INTAKE_MIN_POLL_SECONDS,
  type SlackIntakeScheduleWindow
} from './slack-intake-schedule'

/** The schedule as people write and read it: `Mon-Fri 08:00-20:00 60s`. */

const DAY_ALIASES: Record<string, number[]> = {
  weekdays: [1, 2, 3, 4, 5],
  weekends: [6, 7],
  daily: [1, 2, 3, 4, 5, 6, 7]
}

/** `60`, `60s`, `10m`, `1h` -> seconds, within the poll bounds; throws on anything else. */
export function parseSlackIntakeInterval(value: string): number {
  const match = /^(\d+)\s*([smh]?)$/i.exec(value.trim())
  const unit = { '': 1, s: 1, m: 60, h: 3600 }[match?.[2]?.toLowerCase() ?? '']
  const seconds = match && unit ? Number(match[1]) * unit : Number.NaN
  if (
    !Number.isInteger(seconds) ||
    seconds < SLACK_INTAKE_MIN_POLL_SECONDS ||
    seconds > SLACK_INTAKE_MAX_POLL_SECONDS
  ) {
    throw new Error(
      `Interval "${value}" must be ${SLACK_INTAKE_MIN_POLL_SECONDS}s to 1h, e.g. 60s, 10m or 1h.`
    )
  }
  return seconds
}

function parseDay(token: string): number | null {
  const lower = token.trim().toLowerCase()
  if (/^[1-7]$/.test(lower)) {
    return Number(lower)
  }
  const index = FULL_DAY_NAMES.findIndex((name) => lower.length >= 3 && name.startsWith(lower))
  return index === -1 ? null : index + 1
}

/** `Mon-Fri`, `1-5`, `Sat,Sun`, `Fri-Mon`, `weekdays`, `weekends`, `daily`. */
function parseDays(value: string): number[] {
  const days = new Set<number>()
  for (const part of value.split(',')) {
    const alias = DAY_ALIASES[part.trim().toLowerCase()]
    if (alias) {
      alias.forEach((day) => days.add(day))
      continue
    }
    const [from, to, extra] = part.split('-')
    const first = parseDay(from ?? '')
    const last = to === undefined ? first : parseDay(to)
    if (first === null || last === null || extra !== undefined) {
      throw new Error(`Unknown days "${value}"; use e.g. Mon-Fri, 1-5, Sat,Sun or weekdays.`)
    }
    for (let day = first; ; day = (day % 7) + 1) {
      days.add(day)
      if (day === last) {
        break
      }
    }
  }
  return [...days].sort((left, right) => left - right)
}

/** `<days> <HH:MM>-<HH:MM> <interval>`, e.g. `Mon-Fri 08:00-20:00 60s`; throws with a reason. */
export function parseSlackIntakeWindow(value: string): SlackIntakeScheduleWindow {
  const parts = value.trim().split(/\s+/)
  const [days, hours, interval] = parts
  const [startText, endText] = (hours ?? '').split('-')
  const start = minutesOf(startText)
  const end = minutesOf(endText)
  if (parts.length !== 3 || start === null || end === null) {
    throw new Error(`Window "${value}" must look like "Mon-Fri 08:00-20:00 60s".`)
  }
  if (start >= end) {
    throw new Error(
      `Window "${value}" must end after it starts on the same day (split overnight windows in two).`
    )
  }
  return {
    days: parseDays(days ?? ''),
    start: clock(start),
    end: clock(end),
    intervalSeconds: parseSlackIntakeInterval(interval ?? '')
  }
}

/** Windows separated by `;`. */
export function parseSlackIntakeWindows(value: string): SlackIntakeScheduleWindow[] {
  const windows = value
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map(parseSlackIntakeWindow)
  if (windows.length > SLACK_INTAKE_MAX_WINDOWS) {
    throw new Error(`At most ${SLACK_INTAKE_MAX_WINDOWS} windows.`)
  }
  return windows
}

/** 45 -> 45s, 60 -> 60s, 600 -> 10m, 3600 -> 1h. */
export function formatSlackIntakeInterval(seconds: number): string {
  if (seconds < 120 || seconds % 60 !== 0) {
    return `${seconds}s`
  }
  return seconds % 3600 === 0 ? `${seconds / 3600}h` : `${seconds / 60}m`
}

function dayRuns(days: number[]): string {
  const name = (day: number) => {
    const short = DAY_NAMES[day - 1] ?? '?'
    return short[0].toUpperCase() + short.slice(1)
  }
  const runs: string[] = []
  for (let index = 0; index < days.length;) {
    let end = index
    while (end + 1 < days.length && days[end + 1] === days[end] + 1) {
      end += 1
    }
    runs.push(end > index ? `${name(days[index])}-${name(days[end])}` : name(days[index]))
    index = end + 1
  }
  return runs.join(',')
}

export function formatSlackIntakeWindow(
  window: SlackIntakeScheduleWindow,
  withInterval = true
): string {
  const hours = `${dayRuns(window.days)} ${window.start}-${window.end}`
  return withInterval ? `${hours} ${formatSlackIntakeInterval(window.intervalSeconds)}` : hours
}

export function slackIntakeWeekdayName(weekday: number): string {
  return dayRuns([weekday])
}
