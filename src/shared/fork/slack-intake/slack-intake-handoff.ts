import type { WorkspaceAttachment } from '../../worktree/types'
import type { TuiAgent } from '../../agent-launch/catalog/tui-agent'
import { normalizeSlackReferenceLabel, slackThreadReference } from '../slack/slack-thread-url'
import {
  classifySlackMention,
  slackChannelLabel,
  slackIntakeAgentPrompt,
  slackIntakeFollowUpText,
  slackIntakeWorkspaceNames,
  slackMentionSummary,
  type SlackMessage
} from './slack-intake-classify'
import type { SlackHandOffResult, SlackMention } from './slack-intake-poller'
import {
  matchProjectForPullRequest,
  projectRemoteKeys,
  resolveQuestionProject,
  type SlackIntakeProject
} from './slack-intake-projects'
import type { SlackIntakeSettings } from './slack-intake-settings'

export type LinkedWorkspace = {
  id: string
  name: string
  kind: 'worktree' | 'folder'
  archived: boolean
  /** Agent terminals in the workspace; `live` means a running PTY. */
  agents: { terminal: string; live: boolean; agent: TuiAgent | null }[]
}

/** Setup as the create left it: running in a terminal to wait on, or settled without one. */
export type SlackIntakeSetupStart =
  | { state: 'running'; terminal: string }
  | { state: 'none' }
  | { state: 'untracked' }
  | { state: 'skipped'; reason: string }
  | { state: 'failed'; reason: string }

export type SlackIntakeSetupResult = { exitCode: number | null; timedOut?: boolean }

/** What the hand-off needs from the Orca runtime; the main process adapts OrcaRuntimeService to it. */
export type SlackIntakeWorkspacePort = {
  listProjects: () => Promise<SlackIntakeProject[]>
  /** Raw git remote URLs of a local git project (empty when unknown). */
  projectRemoteUrls: (project: SlackIntakeProject) => Promise<string[]>
  /** Workspaces that link this URL (a Slack thread or a PR). */
  findLinkedWorkspaces: (url: string) => Promise<LinkedWorkspace[]>
  /** False when the terminal is not at the agent's composer (busy, exited or a shell). */
  sendToAgent: (terminal: string, agent: TuiAgent, text: string) => Promise<boolean>
  launchAgent: (
    workspace: Pick<LinkedWorkspace, 'id' | 'name'>,
    agent: TuiAgent,
    prompt: string
  ) => Promise<void>
  /** Adds the attachment unless an equal reference is linked; true when it was added. */
  linkReference: (workspace: LinkedWorkspace, item: WorkspaceAttachment) => Promise<boolean>
  createWorkspace: (input: {
    project: SlackIntakeProject
    name: string
    displayName: string
    linkedItems: WorkspaceAttachment[]
    linkedPR: number | null
    agent: TuiAgent
  }) => Promise<{ id: string; name: string; setup: SlackIntakeSetupStart }>
  /** Resolves when the setup terminal reports its exit status (or the wait times out). */
  waitForSetup: (terminal: string) => Promise<SlackIntakeSetupResult>
}

/** Waits for setup like a normal create's agent would; null when there was nothing to report. */
async function settleSetup(
  port: SlackIntakeWorkspacePort,
  setup: SlackIntakeSetupStart
): Promise<string | null> {
  switch (setup.state) {
    case 'none':
      return null
    case 'untracked':
      return 'setup is running in the background'
    case 'skipped':
      return `setup skipped: ${setup.reason}`
    case 'failed':
      return `setup failed to start: ${setup.reason}`
    case 'running': {
      let result: SlackIntakeSetupResult
      try {
        result = await port.waitForSetup(setup.terminal)
      } catch (error) {
        return `setup status unknown: ${error instanceof Error ? error.message : String(error)}`
      }
      if (result.timedOut) {
        return 'setup still running; agent started anyway'
      }
      if (result.exitCode === 0) {
        return 'setup finished'
      }
      return result.exitCode === null
        ? 'setup failed: it ended without an exit status'
        : `setup failed (exit ${result.exitCode})`
    }
  }
}

export type SlackHandOffInput = {
  mention: SlackMention
  /** Root first, as read with conversations.replies; may be empty when it could not be read. */
  thread: readonly SlackMessage[]
  settings: SlackIntakeSettings
  port: SlackIntakeWorkspacePort
}

function asMessage(mention: SlackMention): SlackMessage {
  return { ts: mention.ts, userId: mention.userId, userName: mention.userName, text: mention.text }
}

function slackThreadUrl(mention: SlackMention): string {
  const permalink = mention.permalink ?? ''
  const digits = mention.threadTs.replace('.', '')
  try {
    const host = new URL(permalink).hostname
    return `https://${host}/archives/${mention.channelId}/p${digits}?thread_ts=${mention.threadTs}&cid=${mention.channelId}`
  } catch {
    return `https://slack.com/archives/${mention.channelId}/p${digits}?thread_ts=${mention.threadTs}&cid=${mention.channelId}`
  }
}

function prAttachment(url: string, number: number): WorkspaceAttachment {
  return { provider: 'github', type: 'pr', number, url }
}

/** Related work first (same thread, then same PR); otherwise a new workspace with the owner's agent. */
export async function handOffSlackMention(input: SlackHandOffInput): Promise<SlackHandOffResult> {
  const { mention, thread, settings, port } = input
  const root = thread[0]
  const kind = classifySlackMention(mention.text, root?.text ?? '')
  const summary = slackMentionSummary(mention.text, root?.text ?? '')
  const names = slackIntakeWorkspaceNames({
    kind,
    channelName: mention.channelName,
    channelId: mention.channelId,
    summary
  })
  const threadUrl = slackThreadUrl(mention)
  const threadItem: WorkspaceAttachment = {
    ...slackThreadReference(threadUrl),
    title: normalizeSlackReferenceLabel(names.threadLabel)
  }
  const channelLabel = slackChannelLabel(mention.channelName, mention.channelId)
  const base = { summary, threadUrl, kind: kind.kind } as const
  const fullPrompt = (): string =>
    slackIntakeAgentPrompt({ kind, channelLabel, threadUrl, thread, mention: asMessage(mention) })

  const open = (list: LinkedWorkspace[]): LinkedWorkspace | undefined =>
    list.find((workspace) => !workspace.archived)
  const related =
    open(await port.findLinkedWorkspaces(threadItem.url ?? threadUrl)) ??
    (kind.kind === 'pr-review' ? open(await port.findLinkedWorkspaces(kind.pr.url)) : undefined)
  if (related) {
    const live = related.agents.find((agent) => agent.live)
    const text = slackIntakeFollowUpText({ channelLabel, threadUrl, mention: asMessage(mention) })
    const sent = live
      ? await port.sendToAgent(live.terminal, live.agent ?? settings.agent, text)
      : false
    if (!sent) {
      await port.launchAgent(related, settings.agent, fullPrompt())
    }
    const linked = await port.linkReference(related, threadItem)
    return {
      ...base,
      action: 'delivered',
      detail: `${sent ? 'sent to the running agent' : 'started an agent'} in ${related.name}${linked ? '; linked the thread' : ''}`,
      workspaceId: related.id,
      workspaceName: related.name
    }
  }

  const projects = await port.listProjects()
  let project: SlackIntakeProject | null
  if (kind.kind === 'pr-review') {
    // Saved remote identities first; read git remotes only when they name no project.
    project = matchProjectForPullRequest(
      projects.map((candidate) => ({
        project: candidate,
        remoteKeys: projectRemoteKeys(candidate)
      })),
      kind.pr
    )
    if (!project) {
      const candidates = await Promise.all(
        projects.map(async (candidate) => ({
          project: candidate,
          remoteKeys: projectRemoteKeys(
            candidate,
            await port.projectRemoteUrls(candidate).catch(() => [])
          )
        }))
      )
      project = matchProjectForPullRequest(candidates, kind.pr)
    }
    if (!project) {
      return {
        ...base,
        action: 'skipped',
        detail: `no single project has a git remote for ${kind.pr.owner}/${kind.pr.repo}`
      }
    }
  } else {
    const choice = resolveQuestionProject(projects, settings, {
      id: mention.channelId,
      name: mention.channelName
    })
    if (!choice.project) {
      return { ...base, action: 'skipped', detail: choice.reason }
    }
    project = choice.project
  }

  const created = await port.createWorkspace({
    project,
    name: names.name,
    displayName: names.displayName,
    linkedItems:
      kind.kind === 'pr-review'
        ? [prAttachment(kind.pr.url, kind.pr.number), threadItem]
        : [threadItem],
    linkedPR: kind.kind === 'pr-review' ? kind.pr.number : null,
    agent: settings.agent
  })
  // The agent starts once setup has finished, even when it failed; the workspace is kept either way.
  const setup = await settleSetup(port, created.setup)
  await port.launchAgent(created, settings.agent, fullPrompt())
  return {
    ...base,
    action: 'created',
    detail: `created ${created.name} in ${project.displayName}${setup ? `; ${setup}` : ''}`,
    workspaceId: created.id,
    workspaceName: created.name,
    ...(setup ? { setup } : {})
  }
}
