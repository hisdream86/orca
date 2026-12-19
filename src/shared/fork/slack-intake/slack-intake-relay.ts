import type { SlackIntakeMessage, SlackRawMessage, SlackReadApi } from './slack-intake-message'

/** Relay bots post people's messages for them (a translation app, say): a bot message under the
 *  person's name (`username`), with no `user`. Listed ones count as that person; others stay bots. */

export const SLACK_INTAKE_BOT_HIT_CACHE_LIMIT = 500

type BotHitAuthor = Pick<SlackRawMessage, 'userId' | 'userName' | 'isBot' | 'viaApp' | 'bot'>

/** Search gives a bot's message an empty `user` and no `bot_id`, so such a mention is re-read once
 *  (cached per message) to learn which bot posted it. One per detector. */
export class SlackIntakeBotHits {
  private readonly cache = new Map<string, BotHitAuthor | null>()

  constructor(private readonly replies: SlackReadApi['replies']) {}

  async identify(
    messages: SlackIntakeMessage[],
    guard: (label: string, run: () => Promise<void>) => Promise<void>
  ): Promise<void> {
    for (const message of messages) {
      if (message.kind !== 'mention' || message.userId || message.bot) {
        continue
      }
      await guard('mention authors', async () => {
        const author = await this.lookUp(message)
        if (author) {
          Object.assign(message, { ...author, userName: author.userName ?? message.userName })
        }
      })
    }
  }

  private async lookUp(message: SlackIntakeMessage): Promise<BotHitAuthor | null> {
    const key = `${message.channelId}/${message.ts}`
    const cached = this.cache.get(key)
    if (cached !== undefined) {
      return cached
    }
    const found = (await this.replies(message.channelId, message.threadTs, message.ts)).find(
      (raw) => raw.ts === message.ts
    )
    const author = found
      ? {
          userId: found.userId,
          userName: found.userName,
          isBot: found.isBot,
          viaApp: found.viaApp,
          bot: found.bot ?? null
        }
      : null
    this.cache.set(key, author)
    if (this.cache.size > SLACK_INTAKE_BOT_HIT_CACHE_LIMIT) {
      const oldest = this.cache.keys().next().value
      if (oldest !== undefined) {
        this.cache.delete(oldest)
      }
    }
    return author
  }
}

/** A listed relay bot's message counts as the person it names: not a bot's, and never the owner's
 *  own (it has no `user`), so the mention, thread-reply and DM rules apply to it as to anyone's. */
export function applySlackRelayBots(
  messages: SlackIntakeMessage[],
  relayBotIds: readonly string[]
): void {
  for (const message of messages) {
    if (!message.isBot || !message.bot || !relayBotIds.includes(message.bot.id)) {
      continue
    }
    message.isBot = false
    message.userId = null
    message.userName = message.bot.postsAs ?? message.userName
    message.relayedBy = message.bot.name ?? message.bot.id
  }
}
