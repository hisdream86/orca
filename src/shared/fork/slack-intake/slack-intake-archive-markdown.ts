import type { SlackIntakeChatTranscript } from './slack-intake-archive'
import { slackMessagePermalink } from './slack-intake-message'
import { slackTsFromMillis, type SlackIntakeThreadChat } from './slack-intake-state'

/** An archived chat as Markdown: where in Slack it came from, then every message in order. */

const TOOL_RESULT_CHARS = 1000

function utc(ms: number | null): string {
  return ms === null
    ? 'unknown time'
    : `${new Date(ms).toISOString().slice(0, 19).replace('T', ' ')} UTC`
}

function safe(part: string): string {
  return part.replace(/[^A-Za-z0-9._-]/g, '_')
}

function handOffLines(transcript: SlackIntakeChatTranscript, pattern: RegExp): string[] {
  return transcript.entries.flatMap((entry) =>
    entry.kind === 'message' ? [...entry.text.matchAll(pattern)].map((match) => match[1]) : []
  )
}

/** `<channel>-<thread ts>.md`, or `<channel>-dm-<first ts>.md` for a DM conversation. */
export function slackIntakeArchiveFileName(
  threadKey: string,
  transcript: SlackIntakeChatTranscript,
  chat: SlackIntakeThreadChat
): string {
  const [channelId, threadTs] = threadKey.split('/')
  if (threadTs) {
    return `${safe(channelId)}-${safe(threadTs)}.md`
  }
  const firstTs = handOffLines(transcript, /^ts: (\d+\.\d+)$/gm)[0] ?? slackTsFromMillis(chat.at)
  return `${safe(channelId)}-dm-${safe(firstTs)}.md`
}

function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

export function formatSlackIntakeArchive(input: {
  threadKey: string
  chatId: string
  teamUrl: string | null
  transcript: SlackIntakeChatTranscript
  nowMs: number
}): string {
  const { threadKey, chatId, teamUrl, transcript } = input
  const [channelId, threadTs] = threadKey.split('/')
  const channelNames = handOffLines(transcript, /^channel: \S+ \((.+)\)$/gm)
  const permalinks = [...new Set(handOffLines(transcript, /^permalink: (https?:\/\/\S+)$/gm))]
  const home = threadTs
    ? slackMessagePermalink(teamUrl, channelId, threadTs, threadTs)
    : teamUrl
      ? `${teamUrl.replace(/\/+$/, '')}/archives/${channelId}`
      : null
  const times = transcript.entries.flatMap((entry) => (entry.at === null ? [] : [entry.at]))
  const lines = [
    `# Slack ${threadTs ? 'thread' : 'conversation'} ${channelNames[0] ?? channelId}`,
    '',
    `- Slack ${threadTs ? 'thread' : 'conversation'}: ${home ?? 'unknown'}`,
    `- Channel: ${channelNames[0] ? `${channelNames[0]} ` : ''}(${channelId})${threadTs ? `, thread ${threadTs}` : ''}`,
    `- Bot chat: ${transcript.bot ?? 'unknown bot'} chat ${chatId}${transcript.title ? `, "${transcript.title}"` : ''}`,
    `- From ${utc(times.length ? Math.min(...times) : null)} to ${utc(times.length ? Math.max(...times) : null)}; archived ${utc(input.nowMs)}`,
    `- Workspaces: ${transcript.workspaces.join(', ') || 'none known'}`
  ]
  if (permalinks.length > 0) {
    lines.push('- Messages handed off:', ...permalinks.map((link) => `  - ${link}`))
  }
  if (transcript.items.length > 0) {
    lines.push('- Items:', ...transcript.items.map((item) => `  - ${item}`))
  }
  lines.push('', '## Conversation', '')
  for (const entry of transcript.entries) {
    if (entry.kind === 'message') {
      lines.push(`### ${entry.author} · ${utc(entry.at)}`, '', entry.text.trim() || '(no text)', '')
    } else if (entry.kind === 'tool') {
      lines.push(
        `- ${utc(entry.at)} tool ${entry.name}${entry.failed ? ' (failed)' : ''}: \`${oneLine(entry.command, 300)}\``
      )
      if (entry.result) {
        lines.push(`  - result: ${oneLine(entry.result, TOOL_RESULT_CHARS)}`)
      }
      lines.push('')
    } else {
      lines.push(`- ${utc(entry.at)} ${oneLine(entry.text, 300)}`, '')
    }
  }
  return `${lines.join('\n').trimEnd()}\n`
}
