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
  lastPollAt: number | null
  lastSuccessAt: number | null
  lastError: string | null
  nextPollAt: number | null
  recent: SlackIntakeOutcome[]
}

export const SLACK_INTAKE_RECENT_LIMIT = 50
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
  lastPollAt: null,
  lastSuccessAt: null,
  lastError: null,
  nextPollAt: null,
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
    lastPollAt: nullableNumber(raw.lastPollAt),
    lastSuccessAt: nullableNumber(raw.lastSuccessAt),
    lastError: typeof raw.lastError === 'string' ? raw.lastError : null,
    nextPollAt: nullableNumber(raw.nextPollAt),
    recent: jsonArray(raw.recent).filter(isOutcome).slice(0, SLACK_INTAKE_RECENT_LIMIT)
  }
}

export function withRecentOutcome(
  state: SlackIntakeState,
  outcome: SlackIntakeOutcome
): SlackIntakeState {
  // A retried message keeps one row: its latest outcome.
  const rest = state.recent.filter((entry) => entry.key !== outcome.key)
  return { ...state, recent: [outcome, ...rest].slice(0, SLACK_INTAKE_RECENT_LIMIT) }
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
