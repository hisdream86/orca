import { jsonArray, jsonRecord } from './slack-intake-json'

/** Poller state in `<userData>/fork-slack-intake-state.json`: watermark, dedup ledger and recent outcomes. */

export type SlackIntakeAction = 'created' | 'delivered' | 'skipped' | 'failed'

export type SlackIntakeOutcome = {
  /** `<channel>/<message ts>`. */
  key: string
  at: number
  channelId: string
  channelName: string | null
  ts: string
  author: string | null
  summary: string
  permalink: string | null
  threadUrl: string | null
  kind: 'pr-review' | 'question' | null
  action: SlackIntakeAction
  detail: string
  workspaceId?: string
  workspaceName?: string
  /** How the new workspace's setup went (finished, failed with its exit code, skipped and why). */
  setup?: string
}

export type SlackIntakeState = {
  /** Newest handled message ts; the next window starts an overlap before it. */
  watermarkTs: string | null
  /** Handled `<channel>/<ts>` -> when; pruned once older than the max age. */
  handled: Record<string, number>
  /** Failed hand-offs per key; retried each tick until the cap. */
  failures: Record<string, number>
  lastPollAt: number | null
  lastSuccessAt: number | null
  lastError: string | null
  nextPollAt: number | null
  recent: SlackIntakeOutcome[]
}

export const SLACK_INTAKE_RECENT_LIMIT = 50

export const EMPTY_SLACK_INTAKE_STATE: SlackIntakeState = {
  watermarkTs: null,
  handled: {},
  failures: {},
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
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === 'number' && Number.isFinite(entry[1])
    )
  )
}

function nullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

const ACTIONS: readonly unknown[] = ['created', 'delivered', 'skipped', 'failed']

function isOutcome(value: unknown): value is SlackIntakeOutcome {
  const entry = jsonRecord(value)
  return (
    typeof entry.key === 'string' &&
    typeof entry.at === 'number' &&
    typeof entry.channelId === 'string' &&
    typeof entry.ts === 'string' &&
    typeof entry.detail === 'string' &&
    ACTIONS.includes(entry.action)
  )
}

export function normalizeSlackIntakeState(value: unknown): SlackIntakeState {
  const raw = jsonRecord(value)
  return {
    watermarkTs: isSlackTs(raw.watermarkTs) ? raw.watermarkTs : null,
    handled: numberRecord(raw.handled),
    failures: numberRecord(raw.failures),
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
  // A retried mention keeps one row: its latest outcome.
  const rest = state.recent.filter((entry) => entry.key !== outcome.key)
  return { ...state, recent: [outcome, ...rest].slice(0, SLACK_INTAKE_RECENT_LIMIT) }
}
