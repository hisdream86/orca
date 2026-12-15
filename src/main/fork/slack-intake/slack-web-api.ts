import type { SlackMessage } from '../../../shared/fork/slack-intake/slack-intake-classify'
import type { SlackMention } from '../../../shared/fork/slack-intake/slack-intake-poller'
import { isSlackTs } from '../../../shared/fork/slack-intake/slack-intake-state'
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

export class SlackWebApi {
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
  async searchMentions(
    ownerUserId: string,
    oldestSeconds: number,
    maxPages = 3
  ): Promise<SlackMention[]> {
    const mentions: SlackMention[] = []
    for (let page = 1; page <= maxPages; page += 1) {
      const body = await this.call('search.messages', {
        query: `<@${ownerUserId}>`,
        sort: 'timestamp',
        sort_dir: 'desc',
        count: '100',
        page: String(page)
      })
      const messages = jsonRecord(body.messages)
      const matches = jsonArray(messages.matches)
        .map(toMention)
        .filter((m): m is SlackMention => !!m)
      mentions.push(...matches)
      const reachedOldest = matches.some((m) => Number(m.ts.split('.')[0]) < oldestSeconds)
      if (
        reachedOldest ||
        matches.length === 0 ||
        page >= (Number(jsonRecord(messages.paging).pages) || 1)
      ) {
        break
      }
    }
    return mentions
  }

  async threadMessages(channelId: string, threadTs: string, limit = 200): Promise<SlackMessage[]> {
    const body = await this.call('conversations.replies', {
      channel: channelId,
      ts: threadTs,
      limit: String(limit)
    })
    return jsonArray(body.messages)
      .map((raw) => {
        const message = jsonRecord(raw)
        const profile = jsonRecord(message.user_profile)
        const name = profile.display_name || profile.real_name || message.username
        return isSlackTs(message.ts)
          ? {
              ts: message.ts,
              userId: typeof message.user === 'string' ? message.user : null,
              userName: typeof name === 'string' && name ? name : null,
              text: typeof message.text === 'string' ? message.text : ''
            }
          : null
      })
      .filter((message): message is SlackMessage => message !== null)
  }
}

function toMention(raw: unknown): SlackMention | null {
  const match = jsonRecord(raw)
  const channel = jsonRecord(match.channel)
  const channelId = typeof channel.id === 'string' ? channel.id : null
  if (!channelId || !isSlackTs(match.ts)) {
    return null
  }
  const permalink = typeof match.permalink === 'string' ? match.permalink : null
  // Reply permalinks name their root in ?thread_ts=; a root's permalink names itself.
  const threadTs = (permalink ? parseSlackThreadUrl(permalink)?.threadTs : null) ?? match.ts
  const isPrivateName = channel.is_im === true || channel.is_mpim === true
  return {
    channelId,
    channelName: !isPrivateName && typeof channel.name === 'string' ? channel.name : null,
    ts: match.ts,
    threadTs,
    userId: typeof match.user === 'string' && match.user ? match.user : null,
    userName: typeof match.username === 'string' && match.username ? match.username : null,
    isBot:
      typeof match.bot_id === 'string' ||
      match.subtype === 'bot_message' ||
      (match.bot_profile !== undefined && match.bot_profile !== null),
    text: typeof match.text === 'string' ? match.text : '',
    permalink
  }
}
