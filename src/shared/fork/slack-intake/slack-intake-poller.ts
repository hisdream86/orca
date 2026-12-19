import type { SlackIntakeSettings } from './slack-intake-settings'
import type { SlackIntakeDetectInput } from './slack-intake-detect'
import {
  isSlackDirectConversation,
  slackMessageKey,
  slackThreadGroupKey,
  type SlackIntakeDetection,
  type SlackIntakeMessage
} from './slack-intake-message'
import { slackMessageSummary } from './slack-intake-format'
import {
  compareSlackTs,
  slackTsFromMillis,
  slackTsSeconds,
  SLACK_INTAKE_DM_CHAT_IDLE_MS,
  SLACK_INTAKE_THREAD_CHAT_LIMIT,
  SLACK_INTAKE_THREAD_CHAT_TTL_MS,
  pruneSlackIntakeUnreadable,
  withRecentOutcome,
  type SlackIntakeOutcome,
  type SlackIntakeState
} from './slack-intake-state'

/** What a hand-off did: the bot and the chat it now lives in (null when the chat could not be named). */
export type SlackHandOffResult = { bot: string; chatId: string | null; detail: string }

export const SLACK_INTAKE_OVERLAP_SECONDS = 10 * 60
export const SLACK_INTAKE_MAX_HAND_OFFS_PER_TICK = 5
/** A hand-off that keeps failing is recorded as skipped after this many ticks, so it cannot wedge the queue. */
export const SLACK_INTAKE_MAX_ATTEMPTS = 5

/** Earliest message ts (seconds) the mention search reads: an overlap before the watermark, never past the max age. */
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

/** Skips not listed in recent outcomes: routine, and they would crowd out the hand-offs. */
const UNRECORDED_SKIPS: ReadonlySet<string> = new Set(['own message', 'excluded user'])

/** Whether a skip is listed in recent outcomes, so status shows why a message was passed over. */
export function isRecordedSlackSkip(reason: string): boolean {
  return !UNRECORDED_SKIPS.has(reason)
}

/** Why a message is passed over without a hand-off, or null to hand it off. */
export function slackMessageSkipReason(
  message: SlackIntakeMessage,
  settings: Pick<SlackIntakeSettings, 'ownerUserId' | 'excludeUserIds'>
): string | null {
  if (message.isBot) {
    // A bot posting under a person's name may be a relay bot; name it so it can be listed.
    return message.botCheckError
      ? `bot message (author not checked: ${message.botCheckError})`
      : message.bot?.postsAs
        ? `bot message (${message.bot.id}, posts as ${message.bot.postsAs})`
        : 'bot message'
  }
  if (!message.userId && !message.relayedBy) {
    return 'no author'
  }
  // A relayed message has no `user`, so it is never the owner's own or an excluded user's.
  if (message.userId && message.userId === settings.ownerUserId) {
    return 'own message'
  }
  if (message.userId && settings.excludeUserIds.includes(message.userId)) {
    return 'excluded user'
  }
  if (
    message.kind === 'mention' &&
    (!settings.ownerUserId || !message.text.includes(`<@${settings.ownerUserId}>`))
  ) {
    return 'does not mention the owner'
  }
  return null
}

export type SlackIntakeTickDeps = {
  settings: SlackIntakeSettings
  state: SlackIntakeState
  nowMs: number
  /** Every kind the settings turn on; read errors other than a rate limit come back as problems. */
  detect: (input: SlackIntakeDetectInput) => Promise<SlackIntakeDetection>
  /** Resolves with what was done; rejects when the hand-off failed and must be retried.
   *  `chatId` is the bot chat this Slack thread went to before, if any; `archivePath` the archive of
   *  its earlier, deleted chat when it starts a new one. */
  handOff: (
    message: SlackIntakeMessage,
    chatId: string | null,
    archivePath: string | null
  ) => Promise<SlackHandOffResult>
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

/** The chat a message's thread or DM conversation went to, unless a DM has been quiet too long. */
export function slackIntakeChatFor(
  state: Pick<SlackIntakeState, 'threadChats'>,
  message: SlackIntakeMessage,
  nowMs: number
): string | null {
  const chat = state.threadChats[slackThreadGroupKey(message)]
  if (!chat) {
    return null
  }
  const idle = nowMs - chat.at >= SLACK_INTAKE_DM_CHAT_IDLE_MS
  return isSlackDirectConversation(message) && idle ? null : chat.chatId
}

function pruneThreadChats(
  chats: SlackIntakeState['threadChats'],
  nowMs: number
): SlackIntakeState['threadChats'] {
  return Object.fromEntries(
    Object.entries(chats)
      .filter(([, chat]) => chat.at >= nowMs - SLACK_INTAKE_THREAD_CHAT_TTL_MS)
      .sort(([, left], [, right]) => right.at - left.at)
      .slice(0, SLACK_INTAKE_THREAD_CHAT_LIMIT)
  )
}

/** One poll. Detection errors propagate (the caller records and backs off); hand-off errors stop the tick. */
export async function runSlackIntakeTick(
  deps: SlackIntakeTickDeps
): Promise<SlackIntakeTickResult> {
  const { settings, nowMs } = deps
  let state: SlackIntakeState = { ...deps.state, lastPollAt: nowMs }
  if (!state.watermarkTs) {
    // First start: begin from now rather than replaying the past day.
    const now = slackTsFromMillis(nowMs)
    state = {
      ...state,
      watermarkTs: now,
      startedTs: now,
      lastSuccessAt: nowMs,
      lastError: null
    }
    await deps.save?.(state)
    return { state, handedOff: 0, failure: null }
  }
  const floorSeconds = Math.max(
    Math.floor(nowMs / 1000) - settings.maxAgeHours * 3600,
    slackTsSeconds(state.startedTs ?? state.watermarkTs)
  )
  const floorTs = `${floorSeconds}.000000`
  const detection = await deps.detect({
    settings,
    nowMs,
    mentionOldestSeconds: slackIntakeWindowStart(state.watermarkTs, nowMs, settings.maxAgeHours),
    floorTs,
    sources: state.sources,
    unreadable: state.unreadable
  })
  const messages = detection.messages
    .filter((message) => slackTsSeconds(message.ts) >= floorSeconds)
    .sort((left, right) => compareSlackTs(left.ts, right.ts))

  const advance = (message: SlackIntakeMessage): void => {
    const key = slackMessageKey(message)
    const { [key]: _done, ...failures } = state.failures
    state = {
      ...state,
      handled: { ...state.handled, [key]: nowMs },
      failures,
      watermarkTs:
        compareSlackTs(message.ts, state.watermarkTs ?? message.ts) > 0
          ? message.ts
          : state.watermarkTs
    }
  }
  const record = (
    message: SlackIntakeMessage,
    result: Pick<SlackIntakeOutcome, 'action' | 'detail'> & Partial<SlackHandOffResult>
  ): void => {
    const outcome: SlackIntakeOutcome = {
      key: slackMessageKey(message),
      at: nowMs,
      kind: message.kind,
      channelId: message.channelId,
      channelName: message.channelName,
      ts: message.ts,
      threadTs: message.threadTs,
      author: message.userName ?? message.userId,
      summary: slackMessageSummary(message.text),
      permalink: message.permalink,
      action: result.action,
      detail: message.relayedBy ? `${result.detail} (via ${message.relayedBy})` : result.detail
    }
    if (result.bot) {
      outcome.bot = result.bot
    }
    if (result.chatId) {
      outcome.chatId = result.chatId
    }
    state = withRecentOutcome(state, outcome)
  }

  let handedOff = 0
  let failure: string | null = null
  for (const message of messages) {
    const key = slackMessageKey(message)
    if (state.handled[key] !== undefined) {
      continue
    }
    const skip = slackMessageSkipReason(message, settings)
    if (skip) {
      if (isRecordedSlackSkip(skip)) {
        record(message, { action: 'skipped', detail: skip })
      }
      advance(message)
      continue
    }
    if (handedOff >= SLACK_INTAKE_MAX_HAND_OFFS_PER_TICK) {
      break
    }
    handedOff += 1
    const group = slackThreadGroupKey(message)
    try {
      const chatId = slackIntakeChatFor(state, message, nowMs)
      const archived = chatId === null ? (state.archive.byThread[group]?.path ?? null) : null
      const result = await deps.handOff(message, chatId, archived)
      record(message, { ...result, action: 'handed-off' })
      advance(message)
      if (result.chatId) {
        state = {
          ...state,
          threadChats: { ...state.threadChats, [group]: { chatId: result.chatId, at: nowMs } }
        }
      }
      await deps.save?.(state)
    } catch (error) {
      if (deps.isTransient?.(error)) {
        await deps.save?.(state)
        throw error
      }
      failure = errorText(error)
      const attempts = (state.failures[key] ?? 0) + 1
      if (attempts >= SLACK_INTAKE_MAX_ATTEMPTS) {
        record(message, {
          action: 'skipped',
          detail: `gave up after ${attempts} failed attempts: ${failure}`
        })
        advance(message)
      } else {
        record(message, { action: 'failed', detail: failure })
        state = { ...state, failures: { ...state.failures, [key]: attempts } }
      }
      // Stop here so the watermark never passes a message that still has to be handed off.
      break
    }
  }

  // A source moves on only when nothing read from it is still waiting for a hand-off.
  const pending = new Set(
    messages
      .filter((message) => state.handled[slackMessageKey(message)] === undefined)
      .flatMap((message) => message.sources)
  )
  const sources = { ...state.sources }
  for (const [source, readThrough] of Object.entries(detection.checked)) {
    if (!pending.has(source)) {
      sources[source] = readThrough
    }
  }
  const cutoff = nowMs - (settings.maxAgeHours * 3600 + SLACK_INTAKE_OVERLAP_SECONDS) * 1000
  state = {
    ...state,
    handled: Object.fromEntries(Object.entries(state.handled).filter(([, at]) => at >= cutoff)),
    // An older cursor reads the same as none: both start at the floor.
    sources: Object.fromEntries(
      Object.entries(sources).filter(([, ts]) => slackTsSeconds(ts) >= floorSeconds)
    ),
    threadChats: pruneThreadChats(state.threadChats, nowMs),
    unreadable: pruneSlackIntakeUnreadable({ ...state.unreadable, ...detection.unreadable }, nowMs),
    lastError: failure ?? (detection.problems.join('; ') || null),
    ...(failure ? {} : { lastSuccessAt: nowMs })
  }
  await deps.save?.(state)
  return { state, handedOff, failure }
}
