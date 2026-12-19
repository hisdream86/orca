import type {
  SlackBotIdentity,
  SlackChannelType,
  SlackDirectConversation,
  SlackRawMessage,
  SlackReadApi,
  SlackSearchHit
} from '../../../shared/fork/slack-intake/slack-intake-message'
import {
  isSlackBlockOnlyMessage,
  slackMessageText,
  type SlackMessage
} from '../../../shared/fork/slack-intake/slack-intake-format'
import { isSlackTs, slackTsSeconds } from '../../../shared/fork/slack-intake/slack-intake-state'
import { parseSlackThreadUrl } from '../../../shared/fork/slack/slack-thread-url'
import {
  jsonArray,
  jsonRecord,
  jsonString,
  type JsonRecord
} from '../../../shared/fork/slack-intake/slack-intake-json'

/** Read-only Slack Web API calls. Never posts or reacts; the token never appears in errors or logs. */

export class SlackRateLimitedError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super(`Slack rate limit; retrying in ${retryAfterSeconds}s`)
  }
}

export class SlackApiError extends Error {
  constructor(
    readonly method: string,
    readonly code: string
  ) {
    super(`Slack ${method} failed: ${code}`)
  }
}

export type SlackFetch = (url: string, init: RequestInit) => Promise<Response>

const SLACK_API = 'https://slack.com/api/'
const REQUEST_TIMEOUT_MS = 20_000

export type SlackAuth = { userId: string; teamUrl: string | null }

export class SlackWebApi implements SlackReadApi {
  constructor(
    private readonly token: string,
    private readonly fetchImpl: SlackFetch = (url, init) => fetch(url, init)
  ) {}

  private async call(method: string, params: Record<string, string>): Promise<JsonRecord> {
    let response: Response
    try {
      response = await this.fetchImpl(`${SLACK_API}${method}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8'
        },
        body: new URLSearchParams(params).toString(),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      })
    } catch (error) {
      // Network errors carry no request headers; keep only the message.
      throw new SlackApiError(method, error instanceof Error ? error.name : 'network_error')
    }
    if (response.status === 429) {
      const seconds = Number(response.headers.get('retry-after'))
      throw new SlackRateLimitedError(
        Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 60
      )
    }
    if (!response.ok) {
      throw new SlackApiError(method, `http_${response.status}`)
    }
    const body = jsonRecord(await response.json().catch(() => null))
    if (body.ok !== true) {
      const code = jsonString(body.error) ?? 'invalid_response'
      if (code === 'ratelimited') {
        throw new SlackRateLimitedError(60)
      }
      throw new SlackApiError(method, code)
    }
    return body
  }

  async authTest(): Promise<SlackAuth> {
    const body = await this.call('auth.test', {})
    const userId = typeof body.user_id === 'string' ? body.user_id : ''
    if (!userId) {
      throw new SlackApiError('auth.test', 'no_user_id')
    }
    return { userId, teamUrl: typeof body.url === 'string' ? body.url : null }
  }

  /** Newest first, page by page, until a page reaches past `oldestSeconds` (at most `maxPages`). */
  async search(query: string, oldestSeconds: number, maxPages: number): Promise<SlackSearchHit[]> {
    const hits: SlackSearchHit[] = []
    for (let page = 1; page <= maxPages; page += 1) {
      const body = await this.call('search.messages', {
        query,
        sort: 'timestamp',
        sort_dir: 'desc',
        count: '100',
        page: String(page)
      })
      const messages = jsonRecord(body.messages)
      const matches = jsonArray(messages.matches)
        .map(toSearchHit)
        .filter((hit): hit is SlackSearchHit => hit !== null)
      hits.push(...matches)
      const reachedOldest = matches.some((hit) => slackTsSeconds(hit.ts) < oldestSeconds)
      if (
        reachedOldest ||
        matches.length === 0 ||
        page >= (Number(jsonRecord(messages.paging).pages) || 1)
      ) {
        break
      }
    }
    return hits
  }

  async replies(channelId: string, threadTs: string, oldestTs: string): Promise<SlackRawMessage[]> {
    const body = await this.call('conversations.replies', {
      channel: channelId,
      ts: threadTs,
      oldest: oldestTs,
      inclusive: 'true',
      limit: '200'
    })
    return rawMessages(body.messages)
  }

  /** The owner's DMs and group DMs, up to 1000. */
  async directConversations(maxPages = 5): Promise<SlackDirectConversation[]> {
    const conversations: SlackDirectConversation[] = []
    let cursor = ''
    for (let page = 0; page < maxPages; page += 1) {
      const body = await this.call('users.conversations', {
        types: 'im,mpim',
        exclude_archived: 'true',
        limit: '200',
        ...(cursor ? { cursor } : {})
      })
      for (const raw of jsonArray(body.channels)) {
        const channel = jsonRecord(raw)
        if (typeof channel.id === 'string' && channel.is_user_deleted !== true) {
          conversations.push({ id: channel.id, type: channel.is_mpim === true ? 'mpim' : 'im' })
        }
      }
      cursor = jsonString(jsonRecord(body.response_metadata).next_cursor) ?? ''
      if (!cursor) {
        break
      }
    }
    return conversations
  }

  async history(channelId: string, oldestTs: string): Promise<SlackRawMessage[]> {
    const body = await this.call('conversations.history', {
      channel: channelId,
      oldest: oldestTs,
      inclusive: 'true',
      limit: '100'
    })
    return rawMessages(body.messages)
  }

  /** The conversation's last `limit` top-level messages up to `latestTs`, oldest first. */
  async recentHistory(channelId: string, latestTs: string, limit: number): Promise<SlackMessage[]> {
    const body = await this.call('conversations.history', {
      channel: channelId,
      latest: latestTs,
      inclusive: 'true',
      limit: String(limit)
    })
    return rawMessages(body.messages)
      .toReversed()
      .map(({ ts, userId, userName, text }) => ({ ts, userId, userName, text }))
  }

  async isBotUser(userId: string): Promise<boolean> {
    const body = await this.call('users.info', { user: userId })
    return jsonRecord(body.user).is_bot === true
  }

  /** The whole thread, root first, for the hand-off. */
  async threadMessages(channelId: string, threadTs: string, limit = 200): Promise<SlackMessage[]> {
    const body = await this.call('conversations.replies', {
      channel: channelId,
      ts: threadTs,
      limit: String(limit)
    })
    return rawMessages(body.messages).map(({ ts, userId, userName, text }) => ({
      ts,
      userId,
      userName,
      text
    }))
  }
}

function hasAppMarkers(message: JsonRecord): boolean {
  return (
    typeof message.bot_id === 'string' ||
    typeof message.app_id === 'string' ||
    (message.bot_profile !== undefined && message.bot_profile !== null)
  )
}

/** A bot identity posted it. A person posting through an app with their own token keeps their own
 *  `user` beside the app's `bot_id`, as does an app posting as its bot user; see `viaApp`. */
function isBotMessage(message: JsonRecord): boolean {
  return message.subtype === 'bot_message' || (!jsonString(message.user) && hasAppMarkers(message))
}

/** Search drops app markers, so a block-built message with a person as `user` counts as via an app too. */
function isViaApp(message: JsonRecord): boolean {
  return (
    !isBotMessage(message) &&
    Boolean(jsonString(message.user)) &&
    (hasAppMarkers(message) || isSlackBlockOnlyMessage(message))
  )
}

function botIdentity(message: JsonRecord): SlackBotIdentity | null {
  const profile = jsonRecord(message.bot_profile)
  const id = jsonString(message.bot_id) ?? jsonString(profile.id)
  return id ? { id, name: jsonString(profile.name), postsAs: jsonString(message.username) } : null
}

/** Membership and channel-setting notices: nobody wrote these to the owner. */
const NOTICE_SUBTYPES: readonly unknown[] = [
  'channel_join',
  'channel_leave',
  'group_join',
  'group_leave',
  'channel_topic',
  'channel_purpose',
  'channel_name',
  'channel_archive',
  'channel_unarchive',
  'pinned_item',
  'unpinned_item'
]

function toRawMessage(raw: unknown): SlackRawMessage | null {
  const message = jsonRecord(raw)
  if (!isSlackTs(message.ts) || NOTICE_SUBTYPES.includes(message.subtype)) {
    return null
  }
  const profile = jsonRecord(message.user_profile)
  const name = profile.display_name || profile.real_name || message.username
  return {
    ts: message.ts,
    threadTs: isSlackTs(message.thread_ts) ? message.thread_ts : null,
    userId: jsonString(message.user),
    userName: typeof name === 'string' && name ? name : null,
    isBot: isBotMessage(message),
    viaApp: isViaApp(message),
    bot: botIdentity(message),
    text: slackMessageText(message)
  }
}

function rawMessages(value: unknown): SlackRawMessage[] {
  return jsonArray(value)
    .map(toRawMessage)
    .filter((message): message is SlackRawMessage => message !== null)
}

function channelTypeOf(channel: JsonRecord): SlackChannelType {
  return channel.is_mpim === true ? 'mpim' : channel.is_im === true ? 'im' : 'channel'
}

function toSearchHit(raw: unknown): SlackSearchHit | null {
  const match = jsonRecord(raw)
  const channel = jsonRecord(match.channel)
  const channelId = typeof channel.id === 'string' ? channel.id : null
  if (!channelId || !isSlackTs(match.ts)) {
    return null
  }
  const permalink = typeof match.permalink === 'string' ? match.permalink : null
  // Reply permalinks name their root in ?thread_ts=; a root's permalink names itself.
  const threadTs = (permalink ? parseSlackThreadUrl(permalink)?.threadTs : null) ?? match.ts
  const channelType = channelTypeOf(channel)
  return {
    channelId,
    channelName:
      channelType === 'channel' && typeof channel.name === 'string' ? channel.name : null,
    channelType,
    ts: match.ts,
    threadTs,
    userId: jsonString(match.user),
    userName: jsonString(match.username),
    isBot: isBotMessage(match),
    viaApp: isViaApp(match),
    text: slackMessageText(match),
    permalink
  }
}
