/** Deterministic: no model decides anything here. A PR link in the mention or thread root makes a review. */

export type SlackMessage = {
  ts: string
  userId: string | null
  userName: string | null
  text: string
}

export type GitHubPullRequestRef = {
  host: string
  owner: string
  repo: string
  number: number
  url: string
}

export type SlackMentionKind =
  | { kind: 'pr-review'; pr: GitHubPullRequestRef }
  | { kind: 'question' }

const PR_URL =
  /https?:\/\/((?:[a-z0-9-]+\.)*github(?:\.[a-z0-9-]+)+)\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)/i

export function findGitHubPullRequest(text: string): GitHubPullRequestRef | null {
  const match = PR_URL.exec(text)
  if (!match) {
    return null
  }
  const [, rawHost, owner, rawRepo, digits] = match
  const host = rawHost.toLowerCase()
  const repo = rawRepo.replace(/\.git$/i, '')
  const number = Number(digits)
  if (!Number.isSafeInteger(number) || number <= 0) {
    return null
  }
  return { host, owner, repo, number, url: `https://${host}/${owner}/${repo}/pull/${number}` }
}

export function classifySlackMention(mentionText: string, rootText: string): SlackMentionKind {
  const pr = findGitHubPullRequest(mentionText) ?? findGitHubPullRequest(rootText)
  return pr ? { kind: 'pr-review', pr } : { kind: 'question' }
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

/** A few words for names and labels; falls back to the thread root when the mention is bare. */
export function slackMentionSummary(mentionText: string, rootText = '', maxLength = 60): string {
  const pick = (text: string): string =>
    slackPlainText(text)
      .replace(/https?:\/\/\S+/g, '')
      .replace(/[`*_~>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  const text = pick(mentionText) || pick(rootText)
  if (text.length <= maxLength) {
    return text
  }
  const cut = text.slice(0, maxLength + 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > maxLength / 2 ? cut.slice(0, space) : cut.slice(0, maxLength)).trim()}…`
}

export function slackNameSlug(value: string, maxLength = 40): string {
  return (
    value
      .normalize('NFKD')
      .replace(/[\u0300-\u036F]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, maxLength)
      .replace(/-+$/g, '') || 'thread'
  )
}

export function slackChannelLabel(channelName: string | null, channelId: string): string {
  return channelName ? `#${channelName}` : channelId
}

export type SlackIntakeWorkspaceNames = {
  /** Branch/folder-safe name. */
  name: string
  displayName: string
  /** The Slack thread reference's label, e.g. `#eng · deploy is failing`. */
  threadLabel: string
}

export function slackIntakeWorkspaceNames(input: {
  kind: SlackMentionKind
  channelName: string | null
  channelId: string
  summary: string
}): SlackIntakeWorkspaceNames {
  const channel = slackChannelLabel(input.channelName, input.channelId)
  const summary = input.summary || 'thread'
  const threadLabel = `${channel} · ${summary}`
  if (input.kind.kind === 'pr-review') {
    const { repo, number } = input.kind.pr
    return {
      name: `review-${slackNameSlug(repo, 30)}-${number}`,
      displayName: `review ${repo}#${number}`,
      threadLabel
    }
  }
  return {
    name: `slack-${slackNameSlug(input.channelName ?? input.channelId, 20)}-${slackNameSlug(summary, 30)}`,
    displayName: `${channel} · ${summary}`.slice(0, 80),
    threadLabel
  }
}

const THREAD_TEXT_BUDGET = 12_000
const MESSAGE_TEXT_LIMIT = 2_000

function formatMessage(message: SlackMessage): string {
  const who = message.userName || (message.userId ? `<@${message.userId}>` : 'unknown')
  const text = slackPlainText(message.text, true).trim()
  const bounded = text.length > MESSAGE_TEXT_LIMIT ? `${text.slice(0, MESSAGE_TEXT_LIMIT)}…` : text
  return `[${who}] ${bounded}`
}

/** Root first, then the newest replies that fit; elided replies are marked. */
export function formatSlackThread(messages: readonly SlackMessage[]): string {
  if (messages.length === 0) {
    return '(thread could not be read)'
  }
  const [root, ...replies] = messages
  const head = formatMessage(root)
  const tail: string[] = []
  let used = head.length
  for (let index = replies.length - 1; index >= 0; index -= 1) {
    const line = formatMessage(replies[index])
    if (used + line.length > THREAD_TEXT_BUDGET) {
      tail.unshift(`… ${index + 1} earlier replies omitted …`)
      break
    }
    used += line.length
    tail.unshift(line)
  }
  return [head, ...tail].join('\n\n')
}

const READ_ONLY_RULES = [
  'Work read-only:',
  '- Do not post, reply, react or edit anything in Slack.',
  '- Do not comment, review, approve, merge or push on GitHub, and do not commit.',
  '- Do not call real environments (production, staging, cloud consoles, databases, deploy tools). Read the code and run only local, read-only commands.',
  'When done, write your findings and a suggested reply here; the owner continues from this session.'
].join('\n')

export function slackIntakeAgentPrompt(input: {
  kind: SlackMentionKind
  channelLabel: string
  threadUrl: string
  thread: readonly SlackMessage[]
  mention: SlackMessage
}): string {
  const task =
    input.kind.kind === 'pr-review'
      ? `Review GitHub pull request ${input.kind.pr.url} (check it out read-only, e.g. with \`gh pr diff\` / \`gh pr view\`). Point out bugs, risks and missing tests, and answer what the thread asks.`
      : 'Analyze the question in this Slack thread against the code in this workspace and work out an answer, citing files and lines.'
  return [
    `Orcastra Slack intake: you were mentioned in ${input.channelLabel} (${input.threadUrl}).`,
    task,
    READ_ONLY_RULES,
    `Mention to handle:\n${formatMessage(input.mention)}`,
    `Slack thread:\n${formatSlackThread(input.thread)}`
  ].join('\n\n')
}

/** For a workspace that already follows this thread or PR: only the new mention. */
export function slackIntakeFollowUpText(input: {
  channelLabel: string
  threadUrl: string
  mention: SlackMessage
}): string {
  return [
    `New Slack mention in ${input.channelLabel} (${input.threadUrl}):`,
    formatMessage(input.mention),
    'Same rules as before: read-only, no posting to Slack or GitHub, no real environments.'
  ].join('\n')
}
