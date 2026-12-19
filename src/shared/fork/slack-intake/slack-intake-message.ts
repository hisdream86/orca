import type { SlackIntakeKind } from './slack-intake-settings'

/** Slack messages as intake sees them, and the pure rules for keys, threads and merging. */

export type SlackChannelType = 'channel' | 'im' | 'mpim'

/** A message as Slack's read API returns it, reduced to what intake needs. */
export type SlackRawMessage = {
  ts: string
  /** `thread_ts`: the root's ts for a reply (and for a root with replies); null for a plain message. */
  threadTs: string | null
  userId: string | null
  userName: string | null
  /** Posted by a bot identity: a `bot_message`, or app markers with no person as `user`. */
  isBot: boolean
  /** App markers (`bot_id`, `bot_profile`, `app_id`), or blocks with no text (search drops the markers),
   *  on a message whose `user` is set: a person posting through an app with their own token, or an app
   *  posting as its bot user. `users.info` tells which. */
  viaApp: boolean
  /** The posting bot, when the message carries a `bot_id`; search hits never do. */
  bot?: SlackBotIdentity | null
  text: string
}

/** A bot that posted a message: its `bot_id`, app name, and the `username` it posted under, if any. */
export type SlackBotIdentity = { id: string; name: string | null; postsAs: string | null }

export type SlackSearchHit = Omit<SlackRawMessage, 'threadTs'> & {
  threadTs: string
  channelId: string
  channelName: string | null
  channelType: SlackChannelType
  permalink: string | null
}

export type SlackDirectConversation = { id: string; type: 'im' | 'mpim' }

export type SlackReadApi = {
  /** Newest first, page by page until a page reaches past `oldestSeconds`, at most `maxPages`. */
  search: (query: string, oldestSeconds: number, maxPages: number) => Promise<SlackSearchHit[]>
  /** The thread's messages at or after `oldestTs` (the root may be included). */
  replies: (channelId: string, threadTs: string, oldestTs: string) => Promise<SlackRawMessage[]>
  directConversations: () => Promise<SlackDirectConversation[]>
  /** Top-level messages at or after `oldestTs`. */
  history: (channelId: string, oldestTs: string) => Promise<SlackRawMessage[]>
  /** Whether the user is a bot user (`users.info` `is_bot`). */
  isBotUser: (userId: string) => Promise<boolean>
}

export type SlackIntakeMessage = {
  kind: SlackIntakeKind
  channelId: string
  channelName: string | null
  channelType: SlackChannelType
  ts: string
  /** The thread root's ts (the message's own ts when it is not in a thread). */
  threadTs: string
  userId: string | null
  userName: string | null
  isBot: boolean
  viaApp: boolean
  bot?: SlackBotIdentity | null
  /** A relay bot posted it for the person in `userName`; the bot's name or id. */
  relayedBy?: string
  /** Why an app-posted message counts as a bot's: its author could not be checked. */
  botCheckError?: string
  text: string
  permalink: string | null
  /** Thread and DM sources it was read from (`thread:<channel>/<ts>`, `dm:<channel>`). */
  sources: string[]
}

export type SlackIntakeDetection = {
  messages: SlackIntakeMessage[]
  /** Sources read this tick -> the ts they were read through. */
  checked: Record<string, string>
  /** Kinds that could not be read this tick (not a rate limit), for the status line. */
  problems: string[]
  /** Channels found unreadable this tick -> when; kept in the state, not reported as problems. */
  unreadable: Record<string, number>
}

/** Slack errors that mean this token can never read the channel, rather than that reading failed. */
const UNREADABLE_CHANNEL_ERRORS: ReadonlySet<string> = new Set([
  'channel_not_found',
  'not_in_channel',
  'is_archived',
  'access_denied',
  'team_access_not_granted'
])

export function isSlackUnreadableChannelError(code: string): boolean {
  return UNREADABLE_CHANNEL_ERRORS.has(code)
}

const KIND_PRIORITY: Record<SlackIntakeKind, number> = { mention: 0, dm: 1, 'thread-reply': 2 }

export function slackMessageKey(message: { channelId: string; ts: string }): string {
  return `${message.channelId}/${message.ts}`
}

export function isSlackDirectConversation(
  message: Pick<SlackIntakeMessage, 'channelType'>
): boolean {
  return message.channelType !== 'channel'
}

/** One bot chat per Slack thread. DMs are not threaded in practice, so a DM or group DM is one
 *  conversation (its threads included) and gets one chat, keyed by the channel. */
export function slackThreadGroupKey(
  message: Pick<SlackIntakeMessage, 'channelId' | 'channelType' | 'threadTs'>
): string {
  return isSlackDirectConversation(message)
    ? message.channelId
    : `${message.channelId}/${message.threadTs}`
}

export function slackMessagePermalink(
  teamUrl: string | null,
  channelId: string,
  ts: string,
  threadTs: string
): string | null {
  if (!teamUrl) {
    return null
  }
  const base = `${teamUrl.replace(/\/+$/, '')}/archives/${channelId}/p${ts.replace('.', '')}`
  return threadTs === ts ? base : `${base}?thread_ts=${threadTs}&cid=${channelId}`
}

/** Merges by `<channel>/<ts>`: a message found as several kinds is handed off once, as the first of mention, dm, thread-reply. */
export function mergeSlackIntakeMessages(messages: SlackIntakeMessage[]): SlackIntakeMessage[] {
  const byKey = new Map<string, SlackIntakeMessage>()
  for (const message of messages) {
    const key = slackMessageKey(message)
    const seen = byKey.get(key)
    if (!seen) {
      byKey.set(key, message)
      continue
    }
    const [first, second] =
      KIND_PRIORITY[message.kind] < KIND_PRIORITY[seen.kind] ? [message, seen] : [seen, message]
    byKey.set(key, {
      ...first,
      permalink: first.permalink ?? second.permalink,
      channelName: first.channelName ?? second.channelName,
      sources: [...new Set([...first.sources, ...second.sources])]
    })
  }
  return [...byKey.values()]
}

/** Takes `count` items from `list` starting at `cursor`, wrapping; returns them and the next cursor. */
export function takeRotating<T>(list: readonly T[], cursor: number, count: number): [T[], number] {
  if (list.length === 0 || count <= 0) {
    return [[], 0]
  }
  const start = cursor % list.length
  const taken = Array.from(
    { length: Math.min(count, list.length) },
    (_, i) => list[(start + i) % list.length]
  )
  return [taken, (start + taken.length) % list.length]
}
