import type { SlackIntakeSettings } from './slack-intake-settings'
import {
  compareSlackTs,
  isSlackChannelUnreadable,
  slackTsFromMillis,
  slackTsSeconds
} from './slack-intake-state'
import {
  mergeSlackIntakeMessages,
  slackMessagePermalink,
  takeRotating,
  type SlackChannelType,
  type SlackDirectConversation,
  type SlackIntakeDetection,
  type SlackReadApi
} from './slack-intake-message'
import { SlackIntakeBotUsers } from './slack-intake-bot-users'
import { applySlackRelayBots, SlackIntakeBotHits } from './slack-intake-relay'

/**
 * Deterministic detection, no AI: three read-only sources, merged and deduped per `<channel>/<ts>`.
 * - mention: `search.messages` for `<@OWNER>` from an overlap before the watermark.
 * - thread-reply: `search.messages` for `from:<@OWNER>` over the last week names the threads the owner
 *   posted in (root or reply); a few of them are read with `conversations.replies` each tick, in
 *   rotation, from where each was last read through. A channel the token cannot open is set aside
 *   (`unreadable`) instead of failing every tick.
 * - dm: the owner's im/mpim conversations (`users.conversations`), a few read with
 *   `conversations.history` each tick, in rotation, recently active ones first.
 * Per-tick call counts are bounded below; a 429 ends the tick and the caller backs off.
 */

export const SLACK_INTAKE_MENTION_SEARCH_PAGES = 3
export const SLACK_INTAKE_PARTICIPATION_SEARCH_PAGES = 2
export const SLACK_INTAKE_PARTICIPATION_LOOKBACK_SECONDS = 7 * 24 * 3600
/** The participation search is re-run at most this often; new threads still start from the owner's reply. */
export const SLACK_INTAKE_PARTICIPATION_REFRESH_MS = 5 * 60_000
export const SLACK_INTAKE_MAX_WATCHED_THREADS = 30
export const SLACK_INTAKE_THREAD_READS_PER_TICK = 10
export const SLACK_INTAKE_DM_LIST_REFRESH_MS = 30 * 60_000
export const SLACK_INTAKE_DM_READS_PER_TICK = 10
/** DMs the owner wrote in recently are read every tick, up to this many. */
export const SLACK_INTAKE_HOT_DM_READS = 5
/** Re-read a little before where a source was read through; the ledger drops repeats. */
export const SLACK_INTAKE_SOURCE_OVERLAP_SECONDS = 60

type WatchedThread = {
  channelId: string
  channelName: string | null
  channelType: SlackChannelType
  threadTs: string
  /** The owner's newest message in it: a newly watched thread is read from here. */
  ownerTs: string
}

type Participation = { at: number; threads: WatchedThread[]; hotDms: string[] }

function maxTs(left: string, right: string): string {
  return compareSlackTs(left, right) >= 0 ? left : right
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 200)
}

export type SlackIntakeDetectInput = {
  settings: Pick<SlackIntakeSettings, 'ownerUserId' | 'teamUrl' | 'kinds' | 'relayBotIds'>
  nowMs: number
  /** Mention search reads back to here (seconds). */
  mentionOldestSeconds: number
  /** Nothing older is wanted: the max age, or when intake started. */
  floorTs: string
  /** Where each thread or DM source was last read through with nothing left pending. */
  sources: Readonly<Record<string, string>>
  /** Channels found unreadable before -> when; their threads are not read until it expires. */
  unreadable: Readonly<Record<string, number>>
}

export type SlackIntakeDetectorOptions = {
  /** Errors (a rate limit) that end the whole tick instead of skipping one source. */
  isTransient?: (error: unknown) => boolean
  /** Errors meaning the token can never read that channel (channel_not_found and the like). */
  isUnreadable?: (error: unknown) => boolean
}

/** Holds the rotation cursors and short-lived caches between ticks; one per poller. */
export class SlackIntakeDetector {
  private participation: Participation | null = null
  private dms: { at: number; list: SlackDirectConversation[] } | null = null
  private threadCursor = 0
  private dmCursor = 0
  private readonly botUsers: SlackIntakeBotUsers
  private readonly botHits: SlackIntakeBotHits

  private readonly isTransient: (error: unknown) => boolean
  private readonly isUnreadable: (error: unknown) => boolean

  constructor(
    private readonly api: SlackReadApi,
    options: SlackIntakeDetectorOptions = {}
  ) {
    this.isTransient = options.isTransient ?? (() => false)
    this.isUnreadable = options.isUnreadable ?? (() => false)
    this.botUsers = new SlackIntakeBotUsers((userId) => api.isBotUser(userId), this.isTransient)
    this.botHits = new SlackIntakeBotHits((channelId, threadTs, oldestTs) =>
      api.replies(channelId, threadTs, oldestTs)
    )
  }

  async detect(input: SlackIntakeDetectInput): Promise<SlackIntakeDetection> {
    const owner = input.settings.ownerUserId
    const kinds = new Set(input.settings.kinds)
    const detection: SlackIntakeDetection = {
      messages: [],
      checked: {},
      problems: [],
      unreadable: {}
    }
    if (!owner) {
      return detection
    }
    const guard = async (label: string, run: () => Promise<void>): Promise<void> => {
      try {
        await run()
      } catch (error) {
        if (this.isTransient(error)) {
          throw error
        }
        detection.problems.push(`${label}: ${errorText(error)}`)
      }
    }
    if (kinds.has('mention')) {
      await guard('mentions', () => this.detectMentions(owner, input, detection))
      await this.botHits.identify(detection.messages, guard)
    }
    if (kinds.has('thread-reply') || kinds.has('dm')) {
      // The participation search also names the DMs the owner is active in, read first.
      await guard('thread participation', () => this.refreshParticipation(owner, input.nowMs))
    }
    if (kinds.has('thread-reply')) {
      await this.detectThreadReplies(input, detection, guard)
    }
    if (kinds.has('dm')) {
      await guard('direct messages', () => this.detectDirectMessages(input, detection, guard))
    }
    detection.messages = mergeSlackIntakeMessages(detection.messages)
    applySlackRelayBots(detection.messages, input.settings.relayBotIds)
    await this.botUsers.resolveAppAuthors(owner, input.nowMs, detection)
    return detection
  }

  private async detectMentions(
    owner: string,
    input: SlackIntakeDetectInput,
    detection: SlackIntakeDetection
  ): Promise<void> {
    const hits = await this.api.search(
      `<@${owner}>`,
      input.mentionOldestSeconds,
      SLACK_INTAKE_MENTION_SEARCH_PAGES
    )
    for (const hit of hits) {
      detection.messages.push({ ...hit, kind: 'mention', sources: [] })
    }
  }

  private async refreshParticipation(owner: string, nowMs: number): Promise<void> {
    if (
      this.participation &&
      nowMs - this.participation.at < SLACK_INTAKE_PARTICIPATION_REFRESH_MS
    ) {
      return
    }
    const oldest = Math.floor(nowMs / 1000) - SLACK_INTAKE_PARTICIPATION_LOOKBACK_SECONDS
    const hits = await this.api.search(
      `from:<@${owner}>`,
      oldest,
      SLACK_INTAKE_PARTICIPATION_SEARCH_PAGES
    )
    const threads = new Map<string, WatchedThread>()
    const hotDms = new Map<string, string>()
    for (const hit of hits) {
      if (hit.userId !== owner || slackTsSeconds(hit.ts) < oldest) {
        continue
      }
      if (hit.channelType !== 'channel') {
        hotDms.set(hit.channelId, maxTs(hotDms.get(hit.channelId) ?? hit.ts, hit.ts))
      }
      const key = `${hit.channelId}/${hit.threadTs}`
      const seen = threads.get(key)
      threads.set(key, {
        channelId: hit.channelId,
        channelName: hit.channelName ?? seen?.channelName ?? null,
        channelType: hit.channelType,
        threadTs: hit.threadTs,
        ownerTs: seen ? maxTs(seen.ownerTs, hit.ts) : hit.ts
      })
    }
    const newestFirst = <T>(entries: [T, string][]): T[] =>
      entries.sort((left, right) => compareSlackTs(right[1], left[1])).map(([value]) => value)
    this.participation = {
      at: nowMs,
      threads: newestFirst([...threads.values()].map((thread) => [thread, thread.ownerTs])),
      hotDms: newestFirst([...hotDms.entries()])
    }
  }

  private async detectThreadReplies(
    input: SlackIntakeDetectInput,
    detection: SlackIntakeDetection,
    guard: (label: string, run: () => Promise<void>) => Promise<void>
  ): Promise<void> {
    const unreadable = (channelId: string): boolean =>
      detection.unreadable[channelId] !== undefined ||
      isSlackChannelUnreadable(input.unreadable, channelId, input.nowMs)
    // Unreadable channels give up their watch slots to threads that can be read.
    const watched = (this.participation?.threads ?? [])
      .filter((thread) => !unreadable(thread.channelId))
      .slice(0, SLACK_INTAKE_MAX_WATCHED_THREADS)
    const [threads, next] = takeRotating(
      watched,
      this.threadCursor,
      SLACK_INTAKE_THREAD_READS_PER_TICK
    )
    this.threadCursor = next
    const readAt = slackTsFromMillis(input.nowMs)
    for (const thread of threads) {
      if (unreadable(thread.channelId)) {
        continue
      }
      const source = `thread:${thread.channelId}/${thread.threadTs}`
      const cursor = input.sources[source]
      // A newly watched thread is read from the owner's own newest message in it.
      const oldest = maxTs(input.floorTs, cursor ? overlapBefore(cursor) : thread.ownerTs)
      await guard('thread replies', async () => {
        let replies: Awaited<ReturnType<SlackReadApi['replies']>>
        try {
          replies = await this.api.replies(thread.channelId, thread.threadTs, oldest)
        } catch (error) {
          if (!this.isUnreadable(error)) {
            throw error
          }
          detection.unreadable[thread.channelId] = input.nowMs
          return
        }
        for (const reply of replies) {
          if (reply.ts === thread.threadTs || compareSlackTs(reply.ts, oldest) < 0) {
            continue
          }
          detection.messages.push({
            ...reply,
            kind: 'thread-reply',
            channelId: thread.channelId,
            channelName: thread.channelName,
            channelType: thread.channelType,
            threadTs: thread.threadTs,
            permalink: slackMessagePermalink(
              input.settings.teamUrl,
              thread.channelId,
              reply.ts,
              thread.threadTs
            ),
            sources: [source]
          })
        }
        detection.checked[source] = readAt
      })
    }
  }

  private async detectDirectMessages(
    input: SlackIntakeDetectInput,
    detection: SlackIntakeDetection,
    guard: (label: string, run: () => Promise<void>) => Promise<void>
  ): Promise<void> {
    if (!this.dms || input.nowMs - this.dms.at >= SLACK_INTAKE_DM_LIST_REFRESH_MS) {
      this.dms = { at: input.nowMs, list: await this.api.directConversations() }
    }
    const byId = new Map(this.dms.list.map((dm) => [dm.id, dm]))
    const hot = (this.participation?.hotDms ?? [])
      .map((id) => byId.get(id))
      .filter((dm): dm is SlackDirectConversation => dm !== undefined)
      .slice(0, SLACK_INTAKE_HOT_DM_READS)
    const hotIds = new Set(hot.map((dm) => dm.id))
    const [rotated, next] = takeRotating(
      this.dms.list.filter((dm) => !hotIds.has(dm.id)),
      this.dmCursor,
      SLACK_INTAKE_DM_READS_PER_TICK - hot.length
    )
    this.dmCursor = next
    const readAt = slackTsFromMillis(input.nowMs)
    for (const dm of [...hot, ...rotated]) {
      const source = `dm:${dm.id}`
      const cursor = input.sources[source]
      const oldest = cursor ? maxTs(input.floorTs, overlapBefore(cursor)) : input.floorTs
      await guard('direct messages', async () => {
        for (const raw of await this.api.history(dm.id, oldest)) {
          if (compareSlackTs(raw.ts, oldest) < 0) {
            continue
          }
          const threadTs = raw.threadTs ?? raw.ts
          detection.messages.push({
            ...raw,
            kind: 'dm',
            channelId: dm.id,
            channelName: null,
            channelType: dm.type,
            threadTs,
            permalink: slackMessagePermalink(input.settings.teamUrl, dm.id, raw.ts, threadTs),
            sources: [source]
          })
        }
        detection.checked[source] = readAt
      })
    }
  }
}

function overlapBefore(ts: string): string {
  return `${slackTsSeconds(ts) - SLACK_INTAKE_SOURCE_OVERLAP_SECONDS}.000000`
}
