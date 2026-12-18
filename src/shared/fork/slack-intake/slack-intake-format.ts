import { jsonArray, jsonRecord, jsonString, type JsonRecord } from './slack-intake-json'

/** Slack messages as plain text for the hand-off; deterministic, no model decides anything here. */

export type SlackMessage = {
  ts: string
  userId: string | null
  userName: string | null
  text: string
}

/** Whether the message has no text of its own but blocks or attachments, as apps build them. */
export function isSlackBlockOnlyMessage(message: JsonRecord): boolean {
  return (
    !jsonString(message.text)?.trim() &&
    (jsonArray(message.blocks).length > 0 || jsonArray(message.attachments).length > 0)
  )
}

function blockTexts(block: JsonRecord): string[] {
  return [jsonRecord(block.text), ...jsonArray(block.fields), ...jsonArray(block.elements)]
    .map((part) => jsonString(jsonRecord(part).text))
    .filter((text): text is string => text !== null)
}

/** The message's text; search leaves it empty for block-built messages, so read their block and
 *  attachment text (header, section text and fields, context elements, attachment text). */
export function slackMessageText(message: JsonRecord): string {
  if (!isSlackBlockOnlyMessage(message)) {
    return typeof message.text === 'string' ? message.text : ''
  }
  const attachments = jsonArray(message.attachments).map(jsonRecord)
  const blocks = [
    ...jsonArray(message.blocks),
    ...attachments.flatMap((attachment) => jsonArray(attachment.blocks))
  ].map(jsonRecord)
  const attachmentTexts = attachments.map(
    (attachment) => jsonString(attachment.text) ?? jsonString(attachment.fallback)
  )
  return [...blocks.flatMap(blockTexts), ...attachmentTexts].filter(Boolean).join('\n')
}

/** Slack mrkdwn to plain text: `<url|label>` -> label, `<#C1|eng>` -> #eng, entities decoded. */
export function slackPlainText(text: string, keepUserMentions = false): string {
  return text
    .replace(/<@([UW][A-Z0-9]+)(?:\|([^>]*))?>/g, (_m, id: string, name?: string) =>
      keepUserMentions ? `@${name || id}` : ''
    )
    .replace(
      /<#([CG][A-Z0-9]+)(?:\|([^>]*))?>/g,
      (_m, id: string, name?: string) => `#${name || id}`
    )
    .replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/g, '@$1')
    .replace(/<!subteam\^[A-Z0-9]+(?:\|([^>]*))?>/g, (_m, name?: string) => name ?? '@group')
    .replace(/<((?:https?|mailto):[^|>]+)\|([^>]+)>/g, '$2')
    .replace(/<((?:https?|mailto):[^>]+)>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/** A few words for titles and status; falls back to the thread root when the message is bare. */
export function slackMessageSummary(text: string, rootText = '', maxLength = 60): string {
  const pick = (value: string): string =>
    slackPlainText(value)
      .replace(/https?:\/\/\S+/g, '')
      .replace(/[`*_~>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  const summary = pick(text) || pick(rootText)
  if (summary.length <= maxLength) {
    return summary
  }
  const cut = summary.slice(0, maxLength + 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > maxLength / 2 ? cut.slice(0, space) : cut.slice(0, maxLength)).trim()}…`
}

const THREAD_TEXT_BUDGET = 12_000
const MESSAGE_TEXT_LIMIT = 2_000

export function formatSlackMessage(message: SlackMessage): string {
  const who = message.userName || (message.userId ? `<@${message.userId}>` : 'unknown')
  const text = slackPlainText(message.text, true).trim()
  const bounded = text.length > MESSAGE_TEXT_LIMIT ? `${text.slice(0, MESSAGE_TEXT_LIMIT)}…` : text
  return `[${who}] ${bounded}`
}

/** Oldest first, keeping the newest messages that fit; elided earlier ones are marked. */
export function formatSlackConversation(messages: readonly SlackMessage[]): string {
  const lines: string[] = []
  let used = 0
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const line = formatSlackMessage(messages[index])
    if (used + line.length > THREAD_TEXT_BUDGET) {
      lines.unshift(`… ${index + 1} earlier messages omitted …`)
      break
    }
    used += line.length
    lines.unshift(line)
  }
  return lines.join('\n\n')
}

/** Root first, then the newest replies that fit; elided replies are marked. */
export function formatSlackThread(messages: readonly SlackMessage[]): string {
  if (messages.length === 0) {
    return '(thread could not be read)'
  }
  const [root, ...replies] = messages
  const head = formatSlackMessage(root)
  const tail: string[] = []
  let used = head.length
  for (let index = replies.length - 1; index >= 0; index -= 1) {
    const line = formatSlackMessage(replies[index])
    if (used + line.length > THREAD_TEXT_BUDGET) {
      tail.unshift(`… ${index + 1} earlier replies omitted …`)
      break
    }
    used += line.length
    tail.unshift(line)
  }
  return [head, ...tail].join('\n\n')
}
