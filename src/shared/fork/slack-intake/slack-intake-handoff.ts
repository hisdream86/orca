import { errorCode } from './slack-intake-json'
import type { SlackIntakeMessage } from './slack-intake-message'
import {
  formatSlackThread,
  slackMessageSummary,
  slackPlainText,
  type SlackMessage
} from './slack-intake-format'
import type { SlackHandOffResult } from './slack-intake-poller'
import type { SlackIntakeKind } from './slack-intake-settings'

/** What the hand-off needs from the Orca runtime: `orchestration send --to bot:<name> --type handoff`, in process. */
export type SlackIntakeBotPort = {
  /** `chatId` null starts a new chat (`--chat new`); resolves with the chat it landed in when Orca names it.
   *  Rejects with code `bot_chat_not_found` when `chatId` is no longer one of the bot's chats. */
  send: (input: {
    bot: string
    chatId: string | null
    subject: string
    body: string
  }) => Promise<{ chatId: string | null }>
}

/** The runtime's refusal when `--chat` names a chat the bot no longer has. */
export const SLACK_INTAKE_CHAT_GONE = 'bot_chat_not_found'

const KIND_LABEL: Record<SlackIntakeKind, string> = {
  mention: 'mention',
  'thread-reply': 'reply in your thread',
  dm: 'DM'
}

function channelLabel(message: SlackIntakeMessage): string {
  if (message.channelName) {
    return `#${message.channelName}`
  }
  return message.channelType === 'im'
    ? 'direct message'
    : message.channelType === 'mpim'
      ? 'group DM'
      : message.channelId
}

function asSlackMessage(message: SlackIntakeMessage): SlackMessage {
  return {
    ts: message.ts,
    userId: message.userId,
    userName: message.userName,
    text: message.text
  }
}

/** Subject (the new chat's title) and body: the message's facts and the whole thread, no judgment. */
export function slackIntakeHandoffMail(
  message: SlackIntakeMessage,
  /** Root first, as read with conversations.replies; empty when it could not be read. */
  thread: readonly SlackMessage[]
): { subject: string; body: string } {
  const author = message.userName
    ? `${message.userName} (${message.userId ?? 'unknown id'})`
    : (message.userId ?? 'unknown')
  const summary = slackMessageSummary(message.text, thread[0]?.text ?? '')
  const subject = `Slack ${KIND_LABEL[message.kind]} in ${channelLabel(message)}: ${summary || 'no text'}`
  const body = [
    'Orcastra Slack intake found a new Slack message for you. It only detected it; what to do with it is yours to decide. Orcastra never posts or reacts in Slack.',
    [
      `kind: ${message.kind}`,
      `channel: ${message.channelId}${message.channelName ? ` (#${message.channelName})` : ` (${channelLabel(message)})`}`,
      `ts: ${message.ts}`,
      `thread_ts: ${message.threadTs}`,
      `permalink: ${message.permalink ?? 'unknown'}`,
      `author: ${author}`
    ].join('\n'),
    `Message:\n${slackPlainText(message.text, true).trim() || '(no text)'}`,
    `Full thread (root first):\n${formatSlackThread(thread.length > 0 ? thread : [asSlackMessage(message)])}`,
    'Later messages in this Slack thread are sent to this same chat.'
  ].join('\n\n')
  return { subject: subject.slice(0, 120), body }
}

/** Sends to the thread's earlier chat when there is one, else (or once it is gone) to a new chat. */
export async function handOffSlackMessage(input: {
  message: SlackIntakeMessage
  thread: readonly SlackMessage[]
  bot: string
  chatId: string | null
  port: SlackIntakeBotPort
}): Promise<SlackHandOffResult> {
  const { subject, body } = slackIntakeHandoffMail(input.message, input.thread)
  const send = (chatId: string | null) => input.port.send({ bot: input.bot, chatId, subject, body })
  let note = ''
  let sent: { chatId: string | null }
  if (input.chatId) {
    try {
      sent = { chatId: (await send(input.chatId)).chatId ?? input.chatId }
    } catch (error) {
      if (errorCode(error) !== SLACK_INTAKE_CHAT_GONE) {
        throw error
      }
      note = ` (its earlier chat ${input.chatId} is gone)`
      sent = await send(null)
    }
  } else {
    sent = await send(null)
  }
  return {
    bot: input.bot,
    chatId: sent.chatId,
    detail: `handed to ${input.bot} chat ${sent.chatId ?? '(unnamed)'}${note}`
  }
}
