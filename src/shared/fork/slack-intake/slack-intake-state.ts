import { jsonArray, jsonRecord } from './slack-intake-json'
import { isSlackIntakeKind, type SlackIntakeKind } from './slack-intake-settings'

/** Poller state in `<userData>/fork-slack-intake-state.json`: cursors, dedup ledger, thread chats and recent outcomes. */

export type SlackIntakeAction = 'handed-off' | 'skipped' | 'failed'

export type SlackIntakeOutcome = {
  /** `<channel>/<message ts>`. */
  key: string
  at: number
  kind: SlackIntakeKind
  channelId: string
  channelName: string | null
  ts: string
  threadTs: string
  author: string | null
  summary: string
  permalink: string | null
  action: SlackIntakeAction
  /** `handed to <bot> chat <id>`, the skip reason, or the error. */
  detail: string
  bot?: string
  chatId?: string
}

export type SlackIntakeThreadChat = { chatId: string; at: number }

/** A chat intake made, archived to Markdown on this host and then deleted. */
export type SlackIntakeArchivedChat = { path: string; at: number }

export type SlackIntakeArchiveFailure = { attempts: number; error: string; at: number }

export type SlackIntakeArchiveState = {
  lastSweepAt: number | null
  /** Chats archived and deleted, ever. */
  archivedCount: number
  lastArchivedAt: number | null
  /** Archive files older than the retention removed, ever. */
  removedFiles: number
  /** Thread key (as `threadChats`) -> its latest archive, which a later new chat is pointed at. */
  byThread: Record<string, SlackIntakeArchivedChat>
  /** Newest first. */
  recentPaths: string[]
  /** Thread key -> why its chat could not be archived or deleted yet; retried each sweep. */
  failures: Record<string, SlackIntakeArchiveFailure>
}

export type SlackIntakeState = {
  /** Newest handled message ts; the mention search window starts an overlap before it. */
  watermarkTs: string | null
  /** When intake first started; nothing older is ever handed off. */
  startedTs: string | null
  /** Handled `<channel>/<ts>` -> when; pruned once older than the max age. */
  handled: Record<string, number>
  /** Failed hand-offs per key; retried each tick until the cap. */
  failures: Record<string, number>
  /** Thread and DM sources (`thread:<channel>/<ts>`, `dm:<channel>`) -> ts read through with nothing left pending. */
  sources: Record<string, string>
  /** Slack thread (`<channel>/<thread ts>`, or `<channel>` for a DM's top level) -> the bot chat it goes to. */
  threadChats: Record<string, SlackIntakeThreadChat>
  /** Channels this token cannot open (other org workspaces, Slack Connect, left or deleted) -> when
   *  found; their threads are not read until the entry expires. */
  unreadable: Record<string, number>
  archive: SlackIntakeArchiveState
  lastPollAt: number | null
  lastSuccessAt: number | null
  lastError: string | null
  /** When the next poll is planned (display only; the interval is re-read each wake). */
  nextPollAt: number | null
  /** A Slack rate limit holds every poll, "poll now" included, until then. */
  backoffUntil: number | null
  recent: SlackIntakeOutcome[]
}

export const SLACK_INTAKE_RECENT_LIMIT = 50
/** Skipped rows kept among the recent ones, so skips never push hand-offs and failures out. */
export const SLACK_INTAKE_RECENT_SKIPPED_LIMIT = 20
/** A thread quiet this long starts a new bot chat; also bounds the map. */
export const SLACK_INTAKE_THREAD_CHAT_TTL_MS = 30 * 24 * 3600 * 1000
export const SLACK_INTAKE_THREAD_CHAT_LIMIT = 500
/** A DM conversation keeps its chat while active: a gap this long starts a new chat. */
export const SLACK_INTAKE_DM_CHAT_IDLE_MS = 3 * 24 * 3600 * 1000
/** An unreadable channel is tried again after this, so a later invite or new token recovers it. */
export const SLACK_INTAKE_UNREADABLE_TTL_MS = 7 * 24 * 3600 * 1000
export const SLACK_INTAKE_UNREADABLE_LIMIT = 200

export const EMPTY_SLACK_INTAKE_STATE: SlackIntakeState = {
  watermarkTs: null,
  startedTs: null,
  handled: {},
  failures: {},
  sources: {},
  threadChats: {},
  unreadable: {},
  archive: {
    lastSweepAt: null,
    archivedCount: 0,
    lastArchivedAt: null,
    removedFiles: 0,
    byThread: {},
    recentPaths: [],
    failures: {}
  },
  lastPollAt: null,
  lastSuccessAt: null,
  lastError: null,
  nextPollAt: null,
  backoffUntil: null,
  recent: []
}

const TS = /^\d{9,11}\.\d{6}$/

export function isSlackTs(value: unknown): value is string {
  return typeof value === 'string' && TS.test(value)
}

/** Orders Slack timestamps exactly; Number() loses the microseconds at this magnitude. */
export function compareSlackTs(left: string, right: string): number {
  const [leftSeconds, leftMicros = ''] = left.split('.')
  const [rightSeconds, rightMicros = ''] = right.split('.')
  return (
    Number(leftSeconds) - Number(rightSeconds) ||
    leftMicros.padEnd(6, '0').localeCompare(rightMicros.padEnd(6, '0'))
  )
}

export function slackTsSeconds(ts: string): number {
  return Number(ts.split('.')[0])
}

export function slackTsFromMillis(ms: number): string {
  return `${Math.floor(ms / 1000)}.000000`
}

function numberRecord(value: unknown): Record<string, number> {
  return Object.fromEntries(
    Object.entries(jsonRecord(value)).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === 'number' && Number.isFinite(entry[1])
    )
  )
}

function tsRecord(value: unknown): Record<string, string> {
  return Object.fromEntries(
    Object.entries(jsonRecord(value)).filter((entry): entry is [string, string] =>
      isSlackTs(entry[1])
    )
  )
}

function threadChatRecord(value: unknown): Record<string, SlackIntakeThreadChat> {
  const chats: Record<string, SlackIntakeThreadChat> = {}
  for (const [key, raw] of Object.entries(jsonRecord(value))) {
    const entry = jsonRecord(raw)
    if (typeof entry.chatId === 'string' && entry.chatId && typeof entry.at === 'number') {
      chats[key] = { chatId: entry.chatId, at: entry.at }
    }
  }
  return chats
}

function nullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0
}

export const SLACK_INTAKE_ARCHIVE_RECENT_LIMIT = 10
export const SLACK_INTAKE_ARCHIVE_THREAD_LIMIT = 500

function normalizeArchiveState(value: unknown): SlackIntakeArchiveState {
  const raw = jsonRecord(value)
  const byThread: Record<string, SlackIntakeArchivedChat> = {}
  for (const [key, entry] of Object.entries(jsonRecord(raw.byThread))) {
    const { path, at } = jsonRecord(entry)
    if (typeof path === 'string' && path && typeof at === 'number') {
      byThread[key] = { path, at }
    }
  }
  const failures: Record<string, SlackIntakeArchiveFailure> = {}
  for (const [key, entry] of Object.entries(jsonRecord(raw.failures))) {
    const { attempts, error, at } = jsonRecord(entry)
    if (count(attempts) > 0 && typeof error === 'string' && typeof at === 'number') {
      failures[key] = { attempts: count(attempts), error, at }
    }
  }
  return {
    lastSweepAt: nullableNumber(raw.lastSweepAt),
    archivedCount: count(raw.archivedCount),
    lastArchivedAt: nullableNumber(raw.lastArchivedAt),
    removedFiles: count(raw.removedFiles),
    byThread,
    recentPaths: jsonArray(raw.recentPaths)
      .filter((path): path is string => typeof path === 'string' && path.length > 0)
      .slice(0, SLACK_INTAKE_ARCHIVE_RECENT_LIMIT),
    failures
  }
}

const ACTIONS: readonly unknown[] = ['handed-off', 'skipped', 'failed']

function isOutcome(value: unknown): value is SlackIntakeOutcome {
  const entry = jsonRecord(value)
  return (
    typeof entry.key === 'string' &&
    typeof entry.at === 'number' &&
    isSlackIntakeKind(entry.kind) &&
    typeof entry.channelId === 'string' &&
    typeof entry.ts === 'string' &&
    typeof entry.threadTs === 'string' &&
    typeof entry.detail === 'string' &&
    ACTIONS.includes(entry.action)
  )
}

export function normalizeSlackIntakeState(value: unknown): SlackIntakeState {
  const raw = jsonRecord(value)
  const watermarkTs = isSlackTs(raw.watermarkTs) ? raw.watermarkTs : null
  return {
    watermarkTs,
    // A state from before startedTs existed began no later than its watermark.
    startedTs: isSlackTs(raw.startedTs) ? raw.startedTs : watermarkTs,
    handled: numberRecord(raw.handled),
    failures: numberRecord(raw.failures),
    sources: tsRecord(raw.sources),
    threadChats: threadChatRecord(raw.threadChats),
    unreadable: numberRecord(raw.unreadable),
    archive: normalizeArchiveState(raw.archive),
    lastPollAt: nullableNumber(raw.lastPollAt),
    lastSuccessAt: nullableNumber(raw.lastSuccessAt),
    lastError: typeof raw.lastError === 'string' ? raw.lastError : null,
    nextPollAt: nullableNumber(raw.nextPollAt),
    backoffUntil: nullableNumber(raw.backoffUntil),
    recent: jsonArray(raw.recent).filter(isOutcome).slice(0, SLACK_INTAKE_RECENT_LIMIT)
  }
}

export function withRecentOutcome(
  state: SlackIntakeState,
  outcome: SlackIntakeOutcome
): SlackIntakeState {
  // A retried message keeps one row: its latest outcome.
  const rest = state.recent.filter((entry) => entry.key !== outcome.key)
  let skipped = 0
  const recent = [outcome, ...rest].filter(
    (entry) => entry.action !== 'skipped' || ++skipped <= SLACK_INTAKE_RECENT_SKIPPED_LIMIT
  )
  return { ...state, recent: recent.slice(0, SLACK_INTAKE_RECENT_LIMIT) }
}

export function isSlackChannelUnreadable(
  unreadable: Readonly<Record<string, number>>,
  channelId: string,
  nowMs: number
): boolean {
  const at = unreadable[channelId]
  return at !== undefined && nowMs - at < SLACK_INTAKE_UNREADABLE_TTL_MS
}

/** Drops expired entries and keeps the newest up to the limit. */
export function pruneSlackIntakeUnreadable(
  unreadable: Readonly<Record<string, number>>,
  nowMs: number
): Record<string, number> {
  return Object.fromEntries(
    Object.entries(unreadable)
      .filter(([channelId]) => isSlackChannelUnreadable(unreadable, channelId, nowMs))
      .sort(([, left], [, right]) => right - left)
      .slice(0, SLACK_INTAKE_UNREADABLE_LIMIT)
  )
}
