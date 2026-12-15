import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { Repo } from '../../../shared/repository/repo-types'
import type { WorkspaceAttachment } from '../../../shared/worktree/types'
import { isTuiAgent } from '../../../shared/agent-launch/catalog/tui-agent-config'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { parseGitRemoteVerboseOutput } from '../../../shared/git/remotes/git-remote-identity'
import { getWorkspaceReferenceIdentity } from '../../../shared/workspace-attachments/workspace-reference-identity'
import { hostQualifiedRepoSelector } from '../../runtime/workspaces/catalog/runtime-repo-selector'
import { deliverTerminalAgentLaunchPrompt } from '../../runtime/rpc/methods/agent-launch/agent-launch-terminal-prompt'
import { gitExecFileAsync } from '../../git/command-runner/git-exec-file'
import type {
  LinkedWorkspace,
  SlackIntakeWorkspacePort
} from '../../../shared/fork/slack-intake/slack-intake-handoff'

const FOLDER_PREFIX = 'folder:'
const AGENT_TITLE = 'Slack intake'

/** Projects another paired runtime serves are that runtime's; workspaces are created where this poller runs. */
function servedHere(repo: Repo): boolean {
  return !repo.executionHostId?.startsWith('runtime:')
}

function isLocalGitRepo(repo: Repo): boolean {
  return repo.kind !== 'folder' && getRepoExecutionHostId(repo) === 'local'
}

/** Adapts the Orca runtime to the hand-off's narrow port (see slack-intake-handoff.ts). */
export function createSlackIntakeRuntimePort(
  runtime: OrcaRuntimeService
): SlackIntakeWorkspacePort {
  const reposById = (): Map<string, Repo> =>
    new Map(
      runtime
        .listRepos()
        .filter(servedHere)
        .map((repo) => [repo.id, repo])
    )

  return {
    listProjects: async () => [...reposById().values()],

    projectRemoteUrls: async (project) => {
      const repo = reposById().get(project.id)
      if (!repo || !isLocalGitRepo(repo)) {
        return []
      }
      const { stdout } = await gitExecFileAsync(['remote', '-v'], { cwd: repo.path })
      return parseGitRemoteVerboseOutput(String(stdout)).map((entry) => entry.url)
    },

    findLinkedWorkspaces: async (url) => {
      let result: Awaited<ReturnType<OrcaRuntimeService['findWorkspaceReferences']>>
      try {
        result = await runtime.findWorkspaceReferences({
          query: url,
          includeArchived: false,
          limit: 10
        })
      } catch {
        return []
      }
      const byId = new Map<string, LinkedWorkspace>()
      for (const match of result.matches) {
        const existing = byId.get(match.workspace.id)
        const agents = match.agents
          .filter((agent) => agent.terminal)
          .map((agent) => ({
            terminal: agent.terminal!,
            live: agent.liveness === 'live',
            agent: isTuiAgent(agent.agent) ? agent.agent : null
          }))
        byId.set(match.workspace.id, {
          id: match.workspace.id,
          name: match.workspace.name,
          kind: match.workspace.kind,
          archived: match.workspace.archived,
          agents: [...(existing?.agents ?? []), ...agents]
        })
      }
      return [...byId.values()]
    },

    sendToAgent: async (terminal, agent, text) =>
      deliverTerminalAgentLaunchPrompt({
        runtime,
        handle: terminal,
        agent,
        freshLaunch: false,
        text,
        // Windows cannot prove which agent is foreground; refuse only a proven shell.
        unprovableHost: 'write-unless-shell'
      }).catch(() => false),

    launchAgent: async (workspace, agent, prompt) => {
      await runtime.launchAgentTerminal(`id:${workspace.id}`, {
        agent,
        prompt,
        title: AGENT_TITLE,
        suppressStartupUpdatePrompt: true
      })
    },

    linkReference: async (workspace, item) => {
      const listed = await runtime.listWorkspaceReferences(`id:${workspace.id}`)
      const base: WorkspaceAttachment[] = listed.references.map(
        ({ key: _key, selected: _selected, ...stored }) => stored
      )
      const identity = getWorkspaceReferenceIdentity(item)
      if (base.some((stored) => getWorkspaceReferenceIdentity(stored) === identity)) {
        return false
      }
      const updates = {
        linkedItemsBase: base,
        linkedItems: [...base, item],
        linkedItemsSelectionChanged: false
      }
      const target = listed.worktree
      if (target.kind === 'folder') {
        await runtime.updateFolderWorkspace(target.id.slice(FOLDER_PREFIX.length), updates)
      } else {
        const selector = target.identity ? `identity:${target.identity.key}` : `id:${target.id}`
        await runtime.updateManagedWorktreeMeta(selector, updates, undefined)
      }
      return true
    },

    createWorkspace: async (input) => {
      const repo = reposById().get(input.project.id)
      if (!repo) {
        throw new Error(`Project ${input.project.displayName} is no longer available.`)
      }
      const created = await runtime.createManagedWorktree({
        repoSelector: hostQualifiedRepoSelector(`id:${repo.id}`, getRepoExecutionHostId(repo)),
        name: input.name,
        displayName: input.displayName,
        linkedPR: input.linkedPR,
        linkedItems: input.linkedItems,
        activate: false,
        // Setup scripts can install or call out; a read-only review does not need them.
        setupDecision: 'skip',
        createdWithAgent: input.agent,
        startupAgent: input.agent,
        startupPrompt: input.prompt,
        startupSuppressUpdatePrompt: true,
        startupTitle: AGENT_TITLE,
        telemetrySource: 'unknown',
        // Owner-owned and top level: never inferred as a child of another workspace or bot.
        lineage: { noParent: true }
      })
      return {
        id: created.worktree.id,
        name: created.worktree.displayName || input.displayName
      }
    }
  }
}
