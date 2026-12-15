import type { WorkspaceAttachment } from '../../worktree/types'

export type ParsedSlackThreadUrl = {
  host: string
  /** Only app.slack.com client links carry it; archive permalinks name the team by subdomain. */
  teamId?: string
  channelId: string
  /** The thread root's message ts, e.g. 1700000000.123456. */
  threadTs: string
  /** Canonical https link that opens the thread. */
  url: string
}

const CHANNEL_ID = /^[CDG][A-Z0-9]{6,}$/
const TEAM_ID = /^[TE][A-Z0-9]{6,}$/
const MESSAGE_TS = /^\d{9,11}\.\d{6}$/
const ARCHIVES_ROUTE = /^\/archives\/([A-Za-z0-9]+)\/p(\d{15,17})\/*$/
const CLIENT_THREAD_ROUTE =
  /^\/client\/([A-Za-z0-9]+)\/([A-Za-z0-9]+)\/thread\/([A-Za-z0-9]+)-(\d+\.\d+)\/*$/

export function isSlackHostname(hostname: string): boolean {
  return /(?:^|\.)slack\.com$/i.test(hostname)
}

function permalinkTs(digits: string): string {
  return `${digits.slice(0, -6)}.${digits.slice(-6)}`
}

export function slackThreadIdentifier(channelId: string, threadTs: string): string {
  return `${channelId}/${threadTs}`
}

export function parseSlackThreadIdentifier(
  identifier: string | undefined
): { channelId: string; threadTs: string } | null {
  const [channelId, threadTs, extra] = (identifier ?? '').split('/')
  return extra === undefined && CHANNEL_ID.test(channelId ?? '') && MESSAGE_TS.test(threadTs ?? '')
    ? { channelId, threadTs }
    : null
}

/** Reads a Slack message or thread permalink offline; no Slack API or token is involved. */
export function parseSlackThreadUrl(value: string): ParsedSlackThreadUrl | null {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return null
  }
  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.username ||
    url.password ||
    !isSlackHostname(url.hostname)
  ) {
    return null
  }
  const host = url.hostname.toLowerCase()
  const archive = ARCHIVES_ROUTE.exec(url.pathname)
  if (archive) {
    const channelId = archive[1].toUpperCase()
    const messageTs = permalinkTs(archive[2])
    // A reply's permalink names its thread root in ?thread_ts=; the root is the reference.
    const rootTs = url.searchParams.get('thread_ts') ?? messageTs
    if (!CHANNEL_ID.test(channelId) || !MESSAGE_TS.test(rootTs)) {
      return null
    }
    const rootDigits = rootTs.replace('.', '')
    return {
      host,
      channelId,
      threadTs: rootTs,
      url: `https://${host}/archives/${channelId}/p${rootDigits}?thread_ts=${rootTs}&cid=${channelId}`
    }
  }
  const client = host === 'app.slack.com' ? CLIENT_THREAD_ROUTE.exec(url.pathname) : null
  if (client) {
    const teamId = client[1].toUpperCase()
    const channelId = client[2].toUpperCase()
    const threadTs = client[4]
    if (
      !TEAM_ID.test(teamId) ||
      !CHANNEL_ID.test(channelId) ||
      client[3].toUpperCase() !== channelId ||
      !MESSAGE_TS.test(threadTs)
    ) {
      return null
    }
    return {
      host,
      teamId,
      channelId,
      threadTs,
      url: `https://${host}/client/${teamId}/${channelId}/thread/${channelId}-${threadTs}`
    }
  }
  return null
}

export function slackThreadReference(input: string): WorkspaceAttachment {
  const slack = parseSlackThreadUrl(input)
  if (!slack) {
    throw new Error('Unsupported Slack URL. Use a message or thread permalink (…/archives/C…/p…).')
  }
  const identifier = slackThreadIdentifier(slack.channelId, slack.threadTs)
  return { provider: 'slack', type: 'issue', number: 0, identifier, url: slack.url }
}

/** Slack host (e.g. acme.slack.com) to workspace team ID, for hosts whose links do not name it. */
export type SlackTeamIds = Record<string, string>

export const SLACK_REFERENCE_LABEL_MAX_LENGTH = 200

/** Accepts a bare host or a URL; null when it is not a Slack workspace host. */
export function normalizeSlackTeamHost(value: string): string | null {
  const trimmed = value.trim()
  let host = trimmed
  try {
    host = new URL(/^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`).hostname
  } catch {
    return null
  }
  host = host.toLowerCase()
  return isSlackHostname(host) && host !== 'slack.com' && host !== 'app.slack.com' ? host : null
}

export function normalizeSlackTeamId(value: string): string | null {
  const id = value.trim().toUpperCase()
  return TEAM_ID.test(id) ? id : null
}

export function normalizeSlackTeamIds(value: unknown): SlackTeamIds {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }
  const entries: [string, string][] = []
  for (const [rawHost, rawTeam] of Object.entries(value)) {
    const host = normalizeSlackTeamHost(rawHost)
    const team = typeof rawTeam === 'string' ? normalizeSlackTeamId(rawTeam) : null
    if (host && team) {
      entries.push([host, team])
    }
  }
  return Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)))
}

/** One line, trimmed and bounded; empty means no label. */
export function normalizeSlackReferenceLabel(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }
  const label = value.replace(/\s+/g, ' ').trim().slice(0, SLACK_REFERENCE_LABEL_MAX_LENGTH).trim()
  return label || undefined
}

/** The Slack desktop app's deep link; the team comes from the link or the host's saved team ID.
 *  thread_ts makes the app open the thread pane rather than only scroll the channel to the message. */
export function slackThreadAppDeepLink(value: string, teamIds: SlackTeamIds = {}): string | null {
  const parsed = parseSlackThreadUrl(value)
  const teamId =
    parsed?.teamId ?? (parsed ? normalizeSlackTeamIds(teamIds)[parsed.host] : undefined)
  if (!parsed || !teamId) {
    return null
  }
  const params = new URLSearchParams({
    team: teamId,
    id: parsed.channelId,
    message: parsed.threadTs,
    thread_ts: parsed.threadTs
  })
  return `slack://channel?${params.toString()}`
}

/** Short readable label: channel ID and the thread's start, e.g. C0123ABC · 2023-11-14 22:13 UTC. */
export function slackThreadLabel(identifier: string | undefined): string | null {
  const parsed = parseSlackThreadIdentifier(identifier)
  if (!parsed) {
    return null
  }
  const date = new Date(Number(parsed.threadTs) * 1000)
  const stamp = Number.isNaN(date.getTime())
    ? parsed.threadTs
    : `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`
  return `${parsed.channelId} · ${stamp}`
}
