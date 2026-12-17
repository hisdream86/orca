import type { SlackIntakeDetection } from './slack-intake-message'

/** How long a `users.info` answer is kept; a failed lookup is retried sooner. */
export const SLACK_INTAKE_BOT_USER_TTL_MS = 24 * 3600 * 1000
export const SLACK_INTAKE_BOT_USER_ERROR_TTL_MS = 3600 * 1000
export const SLACK_INTAKE_BOT_USER_CACHE_LIMIT = 500

type BotUserLookup = { at: number; isBot: boolean } | { at: number; error: string }

/** Tells a person posting through an app from an app posting as its bot user, by `users.info`
 *  `is_bot`; the answers are cached per user. One per detector. */
export class SlackIntakeBotUsers {
  private readonly cache = new Map<string, BotUserLookup>()

  constructor(
    private readonly isBotUser: (userId: string) => Promise<boolean>,
    private readonly isTransient: (error: unknown) => boolean
  ) {}

  /** An app-posted message is a bot's only when its `user` is a bot user. When that cannot be checked
   *  (no `users:read`), an explicit mention is handed off for the bot to judge, while a DM or thread
   *  reply counts as a bot's, so app DMs stay quiet, and names why. A rate limit ends the tick. */
  async resolveAppAuthors(
    owner: string,
    nowMs: number,
    detection: SlackIntakeDetection
  ): Promise<void> {
    for (const message of detection.messages) {
      if (!message.viaApp || message.isBot || !message.userId || message.userId === owner) {
        continue
      }
      const lookup = await this.lookUp(message.userId, nowMs, detection)
      if (!('error' in lookup)) {
        message.isBot = lookup.isBot
      } else if (message.kind !== 'mention') {
        message.isBot = true
        message.botCheckError = lookup.error
      }
    }
  }

  private async lookUp(
    userId: string,
    nowMs: number,
    detection: SlackIntakeDetection
  ): Promise<BotUserLookup> {
    const cached = this.cache.get(userId)
    const ttl =
      cached && 'error' in cached
        ? SLACK_INTAKE_BOT_USER_ERROR_TTL_MS
        : SLACK_INTAKE_BOT_USER_TTL_MS
    if (cached && nowMs - cached.at < ttl) {
      return cached
    }
    let lookup: BotUserLookup
    try {
      lookup = { at: nowMs, isBot: await this.isBotUser(userId) }
    } catch (error) {
      if (this.isTransient(error)) {
        throw error
      }
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 200)
      lookup = { at: nowMs, error: message }
      detection.problems.push(`author check: ${message}`)
    }
    this.cache.delete(userId)
    this.cache.set(userId, lookup)
    if (this.cache.size > SLACK_INTAKE_BOT_USER_CACHE_LIMIT) {
      const oldest = this.cache.keys().next().value
      if (oldest !== undefined) {
        this.cache.delete(oldest)
      }
    }
    return lookup
  }
}
