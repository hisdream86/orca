import type { Repo } from '../../repository/repo-types'
import { normalizeGitRemoteUrl } from '../../git/remotes/git-remote-identity'
import type { GitHubPullRequestRef } from './slack-intake-classify'
import { normalizeSlackChannelKey } from './slack-intake-settings'

export type SlackIntakeProject = Pick<
  Repo,
  'id' | 'path' | 'displayName' | 'kind' | 'gitRemoteIdentity' | 'upstream'
>

export function pullRequestRepoKey(
  pr: Pick<GitHubPullRequestRef, 'host' | 'owner' | 'repo'>
): string {
  return `${pr.host}/${pr.owner}/${pr.repo}`.toLowerCase()
}

/** `host/owner/repo` keys a project is known by: its saved identity, fork parent and any remote URLs read from git. */
export function projectRemoteKeys(
  project: SlackIntakeProject,
  remoteUrls: readonly string[] = []
): string[] {
  const keys = new Set<string>()
  const add = (key: string | null | undefined): void => {
    const normalized = key?.trim().replace(/\/+$/, '').toLowerCase()
    if (normalized) {
      keys.add(normalized)
    }
  }
  add(project.gitRemoteIdentity?.canonicalKey)
  for (const url of remoteUrls) {
    add(normalizeGitRemoteUrl(url))
  }
  if (project.upstream) {
    add(
      `${project.upstream.host ?? 'github.com'}/${project.upstream.owner}/${project.upstream.repo}`
    )
  }
  return [...keys]
}

/** The project whose remote is the PR's repository; null when none or several (never guess). */
export function matchProjectForPullRequest(
  projects: readonly { project: SlackIntakeProject; remoteKeys: readonly string[] }[],
  pr: Pick<GitHubPullRequestRef, 'host' | 'owner' | 'repo'>
): SlackIntakeProject | null {
  const key = pullRequestRepoKey(pr)
  const matches = projects.filter(
    ({ project, remoteKeys }) => project.kind !== 'folder' && remoteKeys.includes(key)
  )
  if (matches.length <= 1) {
    return matches[0]?.project ?? null
  }
  // Several checkouts of one repo: the primary identity breaks the tie, else refuse.
  const primary = matches.filter(
    ({ project }) => project.gitRemoteIdentity?.canonicalKey?.toLowerCase() === key
  )
  return primary.length === 1 ? primary[0].project : null
}

/** Finds a project by id, display name (case-insensitive), path or folder name. */
export function resolveProjectSelector<T extends SlackIntakeProject>(
  projects: readonly T[],
  selector: string | null | undefined
): T | null {
  const wanted = selector?.trim()
  if (!wanted) {
    return null
  }
  const lower = wanted.toLowerCase()
  const byId = projects.find((project) => project.id === wanted)
  if (byId) {
    return byId
  }
  const unique = (candidates: T[]): T | null => (candidates.length === 1 ? candidates[0] : null)
  return (
    unique(projects.filter((project) => project.displayName.toLowerCase() === lower)) ??
    unique(projects.filter((project) => project.path === wanted)) ??
    unique(
      projects.filter(
        (project) => project.path.split(/[\\/]/).findLast(Boolean)?.toLowerCase() === lower
      )
    )
  )
}

export type QuestionProjectChoice<T> =
  | { project: T; source: 'channel' | 'default' }
  | { project: null; reason: string }

export function resolveQuestionProject<T extends SlackIntakeProject>(
  projects: readonly T[],
  settings: { channelProjects: Record<string, string>; defaultProject: string | null },
  channel: { id: string; name: string | null }
): QuestionProjectChoice<T> {
  const keys = [channel.id, channel.name]
    .map((value) => (value ? normalizeSlackChannelKey(value) : null))
    .filter((key): key is string => key !== null)
  const mapped = keys.map((key) => settings.channelProjects[key]).find(Boolean)
  if (mapped) {
    const project = resolveProjectSelector(projects, mapped)
    return project
      ? { project, source: 'channel' }
      : { project: null, reason: `channel mapping names unknown project "${mapped}"` }
  }
  if (settings.defaultProject) {
    const project = resolveProjectSelector(projects, settings.defaultProject)
    return project
      ? { project, source: 'default' }
      : { project: null, reason: `default project "${settings.defaultProject}" not found` }
  }
  return { project: null, reason: 'no channel mapping or default project set' }
}
