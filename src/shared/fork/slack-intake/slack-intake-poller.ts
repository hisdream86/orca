import type { SlackIntakeSettings } from './slack-intake-settings'
import {
  compareSlackTs,
  slackTsFromMillis,
  slackTsSeconds,
  withRecentOutcome,
  type SlackIntakeOutcome,
  type SlackIntakeState
} from './slack-intake-state'

/** One `search.messages` hit, already reduced to what the poller needs. */
export type SlackMention = {
  channelId: string
  channelName: string | null
  ts: string
  /** The thread root's ts (the message's own ts when it starts the thread). */
  threadTs: string
  userId: string | null
  userName: string | null
  isBot: boolean
  text: string
  permalink: string | null
}

export type SlackHandOffResult = Omit<
  SlackIntakeOutcome,
  'key' | 'at' | 'channelId' | 'channelName' | 'ts' | 'author' | 'permalink'
> & { action: 'created' | 'delivered' | 'skipped' }

export const SLACK_INTAKE_OVERLAP_SECONDS = 10 * 60
export const SLACK_INTAKE_MAX_HAND_OFFS_PER_TICK = 5
/** A hand-off that keeps failing is recorded as skipped after this many ticks, so it cannot wedge the queue. */
export const SLACK_INTAKE_MAX_ATTEMPTS = 5

export function slackMentionKey(mention: Pick<SlackMention, 'channelId' | 'ts'>): string {
  return `${mention.channelId}/${mention.ts}`
}

/** Earliest message ts (seconds) this tick reads: an overlap before the watermark, never past the max age. */
export function slackIntakeWindowStart(
  watermarkTs: string,
  nowMs: number,
  maxAgeHours: number
): number {
  return Math.max(
    slackTsSeconds(watermarkTs) - SLACK_INTAKE_OVERLAP_SECONDS,
    Math.floor(nowMs / 1000) - maxAgeHours * 3600
  )
}

/** Why a mention is passed over without a hand-off, or null to hand it off. */
export function slackMentionSkipReason(
  mention: SlackMention,
  settings: Pick<SlackIntakeSettings, 'ownerUserId' | 'excludeUserIds'>
): string | null {
  if (mention.isBot) {
    return 'bot message'
  }
  if (!mention.userId) {
    return 'no author'
  }
  if (mention.userId === settings.ownerUserId) {
    return 'own message'
  }
  if (settings.excludeUserIds.includes(mention.userId)) {
    return 'excluded user'
  }
  if (!settings.ownerUserId || !mention.text.includes(`<@${settings.ownerUserId}>`)) {
    return 'does not mention the owner'
  }
  return null
}

export type SlackIntakeTickDeps = {
  settings: SlackIntakeSettings
  state: SlackIntakeState
  nowMs: number
  /** Mentions of the owner at or after `oldestSeconds`, any order. */
  searchMentions: (oldestSeconds: number) => Promise<SlackMention[]>
  /** Resolves with what was done; rejects when the hand-off failed and must be retried. */
  handOff: (mention: SlackMention) => Promise<SlackHandOffResult>
  /** Persist after each hand-off so a crash mid-tick never repeats one. */
  save?: (state: SlackIntakeState) => Promise<void>
  /** Errors (such as a rate limit) that end the tick without counting as a failed attempt. */
  isTransient?: (error: unknown) => boolean
}

export type SlackIntakeTickResult = {
  state: SlackIntakeState
  handedOff: number
  /** Set when a hand-off failed; the tick stopped there. */
  failure: string | null
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500)
}

/** One poll. Search errors propagate (the caller records and backs off); hand-off errors stop the tick. */
export async function runSlackIntakeTick(
  deps: SlackIntakeTickDeps
): Promise<SlackIntakeTickResult> {
  const { settings, nowMs } = deps
  let state: SlackIntakeState = { ...deps.state, lastPollAt: nowMs }
  if (!state.watermarkTs) {
    // First start: begin from now rather than replaying the past day.
    state = {
      ...state,
      watermarkTs: slackTsFromMillis(nowMs),
      lastSuccessAt: nowMs,
      lastError: null
    }
    await deps.save?.(state)
    return { state, handedOff: 0, failure: null }
  }
  const oldest = slackIntakeWindowStart(state.watermarkTs, nowMs, settings.maxAgeHours)
  const mentions = (await deps.searchMentions(oldest))
    .filter((mention) => slackTsSeconds(mention.ts) >= oldest)
    .sort((left, right) => compareSlackTs(left.ts, right.ts))

  const advance = (mention: SlackMention): void => {
    const key = slackMentionKey(mention)
    const { [key]: _done, ...failures } = state.failures
    state = {
      ...state,
      handled: { ...state.handled, [key]: nowMs },
      failures,
      watermarkTs:
        compareSlackTs(mention.ts, state.watermarkTs ?? mention.ts) > 0
          ? mention.ts
          : state.watermarkTs
    }
  }
  const record = (
    mention: SlackMention,
    result: Omit<
      SlackIntakeOutcome,
      'key' | 'at' | 'channelId' | 'channelName' | 'ts' | 'author' | 'permalink'
    >
  ): void => {
    state = withRecentOutcome(state, {
      key: slackMentionKey(mention),
      at: nowMs,
      channelId: mention.channelId,
      channelName: mention.channelName,
      ts: mention.ts,
      author: mention.userName ?? mention.userId,
      permalink: mention.permalink,
      ...result
    })
  }

  let handedOff = 0
  let failure: string | null = null
  for (const mention of mentions) {
    const key = slackMentionKey(mention)
    if (state.handled[key] !== undefined) {
      continue
    }
    if (slackMentionSkipReason(mention, settings)) {
      advance(mention)
      continue
    }
    if (handedOff >= SLACK_INTAKE_MAX_HAND_OFFS_PER_TICK) {
      break
    }
    handedOff += 1
    try {
      const result = await deps.handOff(mention)
      record(mention, result)
      advance(mention)
      await deps.save?.(state)
    } catch (error) {
      if (deps.isTransient?.(error)) {
        await deps.save?.(state)
        throw error
      }
      failure = errorText(error)
      const attempts = (state.failures[key] ?? 0) + 1
      const base = { summary: '', threadUrl: null, kind: null } as const
      if (attempts >= SLACK_INTAKE_MAX_ATTEMPTS) {
        record(mention, {
          ...base,
          action: 'skipped',
          detail: `gave up after ${attempts} failed attempts: ${failure}`
        })
        advance(mention)
      } else {
        record(mention, { ...base, action: 'failed', detail: failure })
        state = { ...state, failures: { ...state.failures, [key]: attempts } }
      }
      // Stop here so the watermark never passes a mention that still has to be handed off.
      break
    }
  }

  const cutoff = nowMs - (settings.maxAgeHours * 3600 + SLACK_INTAKE_OVERLAP_SECONDS) * 1000
  state = {
    ...state,
    handled: Object.fromEntries(Object.entries(state.handled).filter(([, at]) => at >= cutoff)),
    lastError: failure,
    ...(failure ? {} : { lastSuccessAt: nowMs })
  }
  await deps.save?.(state)
  return { state, handedOff, failure }
}
